// The shared body of a write command: preview unless --execute, then — on the page transport only — read, send once, read back, judge (src/write-plan.mjs).
//
// A write command builds its targets (each carries the built request, the fields a read-back can confirm and the ones it cannot) and says what to read before and after;
// this runs the same flow every time, so the rules hold for every write in the same way:
//
//   * without --execute nothing is read, nothing is sent, no browser is touched — every row is a PREVIEW with the exact request;
//   * with --execute a write goes through the page transport; direct HTTP only for a write the registry records as accepted over HTTP, or for its acceptance run
//     (--http-acceptance) — for an XYS app that is an unsigned send, which the platform refused when it was tried (2026-10-19) (requireWriteTransport, checked before anything is announced);
//   * the request is sent through writePlatform with the registered write id: a request that is not that write's is refused before the transport is used;
//   * one send per target, never retried; the rows after a stop condition (login, risk control, a request that may have gone out unanswered) are not sent.

import { planExitCode, runWritePlan } from '../write-plan.mjs';
import { readPlatform, writePlatform } from '../platform.mjs';
import { writeEntry } from '../write-guard.mjs';
import { XhsError } from '../errors.mjs';
import { httpWriteNote, req, requireWriteTransport, withPage } from './named.mjs';

/** What a preview shows for one target: the request as it will go out. */
export const previewOf = (tg) => ({
    method: tg.request.method, url: tg.request.url, ...(tg.request.headers?.length ? { headers: Object.fromEntries(tg.request.headers) } : {}),
    ...(tg.request.body ? {
        body: (() => {
            let b;
            try { b = JSON.parse(tg.request.body); } catch { return tg.request.body; }
            // a command that re-sends what the platform gave it (third-party ids) shows how many, not who: the body that is SENT is not touched
            return typeof tg.redactBody === 'function' ? tg.redactBody(b) : b;
        })(),
    } : {}),
});

/**
 * @param {object} opts  the command's options (execute, transport, timeout, …)
 * @param {object} ctx   the CLI context (note, env, transportFactory)
 * @param {object} spec
 * @param {object}   spec.site      the run's site (src/sites.mjs)
 * @param {string}   spec.write     the registered write this command is (src/write-guard.mjs)
 * @param {string}  [spec.app]      the signing profile of the app that owns the request (src/sign.mjs)
 * @param {object[]} spec.targets   [{ kind, id, request, requested, unverifiable?, … }] (src/write-plan.mjs)
 * @param {string}   spec.announce  one line on stderr before anything is sent (what will be read and written)
 * @param {object}  [spec.header]   fields put at the top of the result (action, object, …)
 * @param {Function} spec.hooks     ({ t, site, timeoutMs, read }) → { readBefore?, atDesired?, conflict?, refusal?, failure?, readAfter, sideEffects?, report? }; `read(path, spec, readOpts)` is a guarded read (`readOpts`: readPlatform's refusals / verdictInData)
 * @param {Function}[spec.undo]     (target, after, before) → the command that puts this change back (also shown on previews)
 * @param {Function}[spec.recheck]  (target) → the command that reads this object back; given on every row that ends uncertain
 * @param {string}  [spec.previewNote] what the preview says about the write
 * @param {{attempts: number, delayMs: number}} [spec.settle] the read-back may lag the write: read again while it is not at the requested state (src/write-plan.mjs)
 */
export async function runWriteCommand(opts, ctx, spec) {
    const { site, write, app, targets, announce, header = {}, hooks, undo, recheck, previewNote, settle } = spec;
    const entry = writeEntry(write);
    if (!entry) throw new XhsError('WRITE_GUARD', `"${write}" is not a registered write; nothing was sent`, { exitCode: 2 });
    const stoppedOf = (plan) => (plan.stopped ? { code: plan.stopped.code, message: plan.stopped.message } : null);
    if (!opts.execute) {
        const plan = await runWritePlan({ targets, execute: false, preview: previewOf, send: null, readAfter: null, undo });
        return { result: { site: site.id, ...header, executed: false, write: { id: entry.id, risk: entry.risk, undo: entry.undo, validatedLive: Boolean(entry.live) }, ...plan, note: previewNote ?? 'nothing was sent' }, exitCode: 0 };
    }
    const { transport: via, acceptanceRun, unsigned } = requireWriteTransport(opts, ctx, { write, app });   // before anything is announced: direct HTTP is closed unless the registry and the flags open it
    ctx.note(`[WRITE] ${announce}`);
    if (via === 'http') ctx.note(httpWriteNote(write, acceptanceRun, unsigned));
    const where = via === 'http' ? { transport: 'http', httpAcceptanceRun: acceptanceRun, ...(unsigned ? { unsigned: true } : {}) } : {};
    return withPage(opts, ctx, async ({ t, timeoutMs }) => {
        const read = (path, rspec = {}, ropts = {}) => readPlatform(t, req(site, path, rspec), { timeoutMs, ...(app ? { app } : {}), ...ropts });
        const h = hooks({ t, site, timeoutMs, read });
        const plan = await runWritePlan({
            targets, execute: true, preview: previewOf, undo, recheck, settle, ...(ctx.sleep ? { sleep: ctx.sleep } : {}),
            readBefore: h.readBefore, atDesired: h.atDesired, conflict: h.conflict, refusal: h.refusal, failure: h.failure, sideEffects: h.sideEffects, report: h.report,
            send: (tg) => writePlatform(t, tg.request, { write, timeoutMs, ...(app ? { app } : {}) }),
            readAfter: h.readAfter, ...(spec.explain ? { explain: spec.explain } : {}),
        });
        if (plan.stopped) ctx.note(plan.stopped.message);
        return { result: { site: site.id, ...header, ...where, executed: true, write: { id: entry.id, risk: entry.risk, undo: entry.undo, validatedLive: Boolean(entry.live) }, ...plan, stopped: stoppedOf(plan) }, exitCode: planExitCode(plan) };
    }, { writes: true, write, app });
}
