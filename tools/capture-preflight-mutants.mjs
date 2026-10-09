#!/usr/bin/env node
// tools/capture-preflight-mutants.mjs — hand-written mutants of the four-signal rule of `capture` (a request is notSent only when all four signals hold: src/commands/capture.mjs, notSentReason and
// the places that feed it), of the way a --block text treats the CORS preflight of a match (it fails it, like any request that matches: pauseAction) and of the accounting of a dedicated worker's requests,
// and the runner that applies them one at a time to scratch copies. (M43-M59 and M63 were the mutants of the first fix's option A, which let the preflight of a --block match go on; the second review of
// 2026-10-09 measured that it lets the request behind it reach the platform when the pause cannot hold it, and option A was dropped with them. Ids are never reused.)
//
//   node tools/capture-preflight-mutants.mjs                       run every mutant (3 at a time)
//   node tools/capture-preflight-mutants.mjs --only M01,M17        some of them
//   node tools/capture-preflight-mutants.mjs --jobs 2 --timeout 120000 --scratch <dir>
//   node tools/capture-preflight-mutants.mjs --list                the table, nothing is run
//   node tools/capture-preflight-mutants.mjs --check               only look that every `find` occurs exactly once in the file it is for (seconds; nothing is run)
//
// The runner is the one of tools/w0-tools-mutants.mjs (see its header): a mutant is a change of ONE exact piece of one source file (`find` must occur exactly once, else the mutant is BAD and
// nothing is run); it is applied to a scratch copy of this working tree — in a directory under the temporary folder, never in the working tree — and the test files below are run against it with
// the hermetic loader; a failing run (or a timeout) means the mutant was KILLED. A mutant that SURVIVES must carry `explained` (why the change cannot be seen by a test: an equivalent change, or a
// second layer that holds). Run it under `nice -n 15`.
//
// Each mutant drops or weakens ONE condition of the rule, and names the test that kills it (`by`: a piece of that test's title — test/capture-preflight-mutants.test.mjs looks that it exists).
// The rule, in the words of the lab report of 2026-10-08: (1) the request has its OWN preflight on record, ONE, in its session; (2) that preflight failed (loadingFailed, an answer outside 2xx, or failed by
// the run); (3) the request itself failed with no answer and nothing sent; (4) nothing ever paused it. A real escape is never relabelled: with one signal fewer the request stays an escape.
// The property test (test/capture-preflight-fuzz.test.mjs: whatever the model of Chrome says left the browser is never called notSent) is run with the others, and kills a part of the table on its own —
// the part that is about a request which really left; what only the cases can see (the session of a preflight, the reasons, the words, --block) is killed by the test named in `by`.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { main as runMutants } from './w0-tools-mutants.mjs';

const CAPTURE = 'src/commands/capture.mjs';

export const TESTS = [
    'test/capture-preflight.test.mjs',
    'test/capture-preflight-fuzz.test.mjs',
    'test/capture-worker-sw.test.mjs',
    'test/capture-block-writes.test.mjs',
    'test/capture-script-logout.test.mjs',
];

// the titles (pieces of them) of the tests that kill the mutants
const T = {
    quiet: 'QP-E01: a cross-origin write whose CORS preflight the server refuses',
    forms: 'signal 2 by every form',
    s1: 'signal 1 missing',
    s2: 'signal 2 missing',
    s3: 'signal 3 missing',
    s4: 'signal 4 missing',
    session: 'the session of the preflight',
    nested: 'a worker nested in a worker in a frame',
    forced: 'a request that was paused and let go on',
    blockFails: '--block: the CORS preflight of a matching cross-origin write matches the text too and is FAILED by this run',
    blockOwn: '--block: the same when the network layer does not report the failure of the preflight',
    pause: 'pauseAction: a --block text fails whatever the method',
    unit: 'notSentReason: all four signals, each taken away in turn',
    help: 'the help says that a request waiting for a CORS preflight',
    worker: 'a dedicated worker\'s request whose CORS preflight (reported in its frame\'s session) was refused is notSent',
    before: 'before arming: a request the four signals show was never sent is notSent',
    other: 'QP-E01, the other half',
    f1: 'F1: a dedicated worker\'s write that the page started BEFORE arming',
    f1frame: 'F1, the control: a request of a frame of another site',
    f1s3: 'F1, signal 3 for a worker',
    f3: 'F3: a dedicated worker\'s write that was not paused while its own session bypassed service workers',
};

/** [id, what the change does, find, replace, by, explained?] */
const m = (id, what, find, replace, by, explained) => ({ id, file: CAPTURE, tests: TESTS, what, find, replace, by, explained });

export const MUTANTS = [
    // ---- signal 1: the request's own preflight, ONE, in its session; the request not redirected
    m('M01', 'a redirected request may be notSent (its first hop was sent, and the preflight on record is not known to be the last hop\'s)', `    if (hops !== 1) return null;\n`, ``, T.s1),
    m('M02', 'two preflights on record are enough (the first one is taken)', `if (preflights.length !== 1) return null;`, `if (preflights.length < 1) return null;`, T.s1),
    m('M03', 'a request with no preflight on record is taken to have a refused one: a CORS error of the preflight family alone would do', `if (preflights.length !== 1) return null;\n    const pf = preflights[0];`, `const pf = preflights[0] ?? { status: 403, failure: null, stopped: false };`, T.s1),
    m('M04', 'the session of a preflight is not looked at: one reported anywhere is the request\'s own', `.filter((pf) => w.sessions.includes(pf.sid))`, ``, T.session),
    m('M05', 'the tab\'s own session is among the sessions of every request: a frame\'s request takes the page\'s preflight', `const out = [sid ?? null];`, `const out = [sid ?? null, null];`, T.session),
    m('M06', 'a dedicated worker\'s request does not look in the session of the frame that made the worker', `out.push(c.parentSid ?? null)`, `void c.parentSid`, T.worker),
    m('M07', 'only one step up from a nested worker: the workers in between are not walked', `c = c.parentSid ? children.get(c.parentSid) : null) out.push(c.parentSid ?? null);`, `c = null) out.push(c.parentSid ?? null);`, T.nested),
    m('M08', 'the session a child was attached from is not recorded', `parentSid: parentSid ?? null,`, `parentSid: null,`, T.nested),
    m('M09', 'the session an attach event came in is not handed on', `conn.on('Target.attachedToTarget', (p, parent) => { onAttached(p, parent).catch(() => {}); });`, `conn.on('Target.attachedToTarget', (p) => { onAttached(p).catch(() => {}); });`, T.nested),
    m('M10', 'the sessions of a request are only its own, whatever kind it is (the worker\'s walk is not made)', `raw: p.requestId, sessions: preflightSessions(sid),`, `raw: p.requestId, sessions: [sid ?? null],`, T.worker),
    m('M11', 'a request whose initiator names another request is its preflight whatever the initiator\'s type', `p.initiator?.type === 'preflight' && typeof p.initiator.requestId === 'string'`, `typeof p.initiator?.requestId === 'string'`, T.s1),
    m('M12', 'a preflight that is reported twice (it was redirected) is one record', `list.push({ key: keyOf(sid, p.requestId), sid: sid ?? null });`, `if (!list.some((x) => x.key === keyOf(sid, p.requestId))) list.push({ key: keyOf(sid, p.requestId), sid: sid ?? null });`, T.s1),
    m('M13', 'the hop count of the request is not handed to the rule', `hops, failed, responded: responded.has(w.nkey),`, `failed, responded: responded.has(w.nkey),`, T.s1),
    m('M14', 'the rule judges the earlier hops of a redirected request too', `w.notSent = last ? notSentReason({`, `w.notSent = (last || true) ? notSentReason({`, T.s1,
        'the rule itself refuses a request that was redirected (hops is not 1), whichever hop is asked about: judging the earlier hops too changes no answer'),
    // ---- signal 2: that preflight failed
    m('M15', 'a status of 300 counts as an answer inside 2xx', `pf.status >= 200 && pf.status < 300;`, `pf.status >= 200 && pf.status <= 300;`, T.unit),
    m('M16', 'a status of 200 counts as outside 2xx', `pf.status >= 200 && pf.status < 300;`, `pf.status > 200 && pf.status < 300;`, T.unit),
    m('M17', 'a status of 199 counts as inside 2xx', `pf.status >= 200 && pf.status < 300;`, `pf.status >= 100 && pf.status < 300;`, T.unit),
    m('M18', 'a preflight answered 2xx counts as refused', `const refused = Number.isInteger(pf.status) && !ok;`, `const refused = Number.isInteger(pf.status);`, T.s2),
    m('M19', 'an answer outside 2xx is not enough to say that the preflight failed', `if (!refused && !failedItself && !byThisRun) return null;`, `if (!failedItself && !byThisRun) return null;`, T.quiet),
    m('M20', 'a failure of the preflight (loadingFailed) is not enough', `if (!refused && !failedItself && !byThisRun) return null;`, `if (!refused && !byThisRun) return null;`, T.forms),
    m('M21', 'a preflight that this run failed is not enough', `if (!refused && !failedItself && !byThisRun) return null;`, `if (!refused && !failedItself) return null;`, T.blockOwn),
    m('M22', 'the preflight need not have failed at all: it reported nothing, or it was answered 2xx', `    if (!refused && !failedItself && !byThisRun) return null;\n`, ``, T.s2),
    m('M23', 'a preflight that failed after a 2xx answer counts as failed', `const failedItself = pf.failure !== null && pf.failure !== undefined && !ok;`, `const failedItself = pf.failure !== null && pf.failure !== undefined;`, T.s2),
    m('M24', 'a preflight this run failed counts as failed also when it had been answered 2xx', `const byThisRun = pf.stopped === true && !ok;`, `const byThisRun = pf.stopped === true;`, T.unit),
    m('M25', 'the status of the preflight\'s answer is not read', `status: answers.get(key) ?? null,`, `status: null,`, T.quiet),
    m('M26', 'the failure of the preflight is not read', `failure: failures.get(key) ?? null,`, `failure: null,`, T.forms),
    m('M27', 'the failing of the preflight by this run is not read', `stopped: stoppedKeys.has(key) });`, `stopped: false });`, T.blockFails),
    // ---- signal 3: the request itself failed, with no answer and nothing sent
    m('M28', 'the request need not have failed', `if (!failed || responded || sent) return null;`, `if (responded || sent) return null;`, T.s3),
    m('M29', 'an answered request may be notSent', `if (!failed || responded || sent) return null;`, `if (!failed || sent) return null;`, T.s3),
    m('M30', 'a request the network stack reported sending may be notSent', `if (!failed || responded || sent) return null;`, `if (!failed || responded) return null;`, T.s3),
    m('M31', 'an answer is only one with a status', `                responded.add(keyOf(sid, p.requestId));\n                if (Number.isInteger(p.response?.status)) answers.set(keyOf(sid, p.requestId), p.response.status);`, `                if (Number.isInteger(p.response?.status)) { responded.add(keyOf(sid, p.requestId)); answers.set(keyOf(sid, p.requestId), p.response.status); }`, T.s3),
    m('M32', 'an answer is not remembered', `                responded.add(keyOf(sid, p.requestId));\n`, ``, T.s3),
    m('M33', 'the answer of the request is not handed to the rule', `responded: responded.has(w.nkey),`, `responded: false,`, T.s3),
    m('M34', 'the sending of the request is not handed to the rule', `sent: sentAt.has(w.raw),`, `sent: false,`, T.s3),
    // ---- signal 4: nothing ever paused it
    m('M35', 'a paused request may be notSent', `paused: pausedIds.has(w.raw) || pausedAnon.has(writeKey(w.method, w.url)),`, `paused: false,`, T.s4),
    m('M36', 'a paused event with no network id is not looked at', `paused: pausedIds.has(w.raw) || pausedAnon.has(writeKey(w.method, w.url)),`, `paused: pausedIds.has(w.raw),`, T.s4),
    m('M37', 'a paused event with a network id is not looked at', `paused: pausedIds.has(w.raw) || pausedAnon.has(writeKey(w.method, w.url)),`, `paused: pausedAnon.has(writeKey(w.method, w.url)),`, T.s4),
    m('M38', 'a pause before arming (a write that is let go on) is not remembered', `if (p.networkId) pausedIds.add(p.networkId); else pausedAnon.add(writeKey(rq.method, rq.url));`, `if (p.networkId && state.armed) pausedIds.add(p.networkId); else if (!p.networkId) pausedAnon.add(writeKey(rq.method, rq.url));`, T.forced),
    m('M39', 'the paused events with no network id are not remembered', `if (p.networkId) pausedIds.add(p.networkId); else pausedAnon.add(writeKey(rq.method, rq.url));`, `if (p.networkId) pausedIds.add(p.networkId);`, T.s4),
    // ---- the reason
    m('M40', 'any CORS error of the answer is quoted as the preflight\'s refusal', `typeof failed.corsError === 'string' && failed.corsError.includes('Preflight')`, `typeof failed.corsError === 'string'`, T.unit),
    m('M41', 'the reason for a preflight that failed quotes the request\'s error instead of the preflight\'s', `return \`its CORS preflight failed (\${pf.failure.errorText ?? 'failed'})\`;`, `return \`its CORS preflight failed (\${failed.errorText})\`;`, T.forms),
    m('M42', 'the reason for an answer without a CORS error leaves the status out', `\`its CORS preflight was answered \${pf.status} (\${failed.errorText ?? 'failed'})\``, `\`its CORS preflight was answered (\${failed.errorText ?? 'failed'})\``, T.unit),
    // ---- what is said
    m('M60', 'the [NOT_SENT] line does not name the four signals', `(the four signals; see notSent), so by that order they did not leave the browser: `, `(see notSent), so by that order they did not leave the browser: `, T.quiet),
    m('M61', 'blockWrites.note does not say that a request is in notSent only when all four signals hold', `'A request is there ONLY when all four signals hold, each seen by this run`, `'A request is there when it was refused, each seen by this run`, T.quiet),
    m('M62', 'the help does not say that a request nobody paused may still be an escape although nothing arrived', `a preflight that never reported a failure (the page gave the request up while it waited), a redirected request.`, `a redirected request.`, T.help),
    // ---- what the network layer's reports are kept for, and where a request that was not sent is listed
    m('M64', 'the sending of a request (requestWillBeSentExtraInfo) is not remembered', `conn.on('Network.requestWillBeSentExtraInfo', (p) => { sentAt.set(p.requestId, state.phase); });`, `conn.on('Network.requestWillBeSentExtraInfo', () => {});`, T.s3),
    m('M65', 'the failure of a request is not remembered', `failures.set(keyOf(sid, p.requestId), { errorText: typeof p.errorText === 'string' ? p.errorText : null, corsError: typeof p.corsErrorStatus?.corsError === 'string' ? p.corsErrorStatus.corsError : null });`, `void sid;`, T.quiet),
    m('M66', 'the preflights that were reported are not kept for the request they name', `preflightsFor.set(p.initiator.requestId, list);`, ``, T.quiet),
    m('M67', 'the id a paused event carries is not its network id: a paused request is not found by the network layer\'s id', `if (p.networkId) pausedIds.add(p.networkId); else pausedAnon.add(writeKey(rq.method, rq.url));`, `if (p.networkId) pausedIds.add(p.requestId); else pausedAnon.add(writeKey(rq.method, rq.url));`, T.s4),
    m('M68', 'the address of a paused event with no network id keeps its fragment: the address it was reported with has none', `const writeKey = (method, url) => \`\${method} \${String(url ?? '').split('#')[0]}\`;`, `const writeKey = (method, url) => \`\${method} \${String(url ?? '')}\`;`, T.s4),
    m('M69', 'a request seen before arming is never judged notSent: it stays "went out"', `w.notSent = last ? notSentReason({`, `w.notSent = last && w.phase === 'armed' ? notSentReason({`, T.before),
    m('M70', 'the phase in which the network stack sent a request is not remembered: one the page started before arming and the browser sent while armed is called beforeArming', `w.sentPhase = last ? sentAt.get(w.raw) : undefined;`, `w.sentPhase = undefined;`, T.other),
    m('M71', 'a request that was not sent is also listed among those that went out (beforeArming, escaped)', `const went = left.filter((w) => !w.notSent);`, `const went = left;`, T.quiet),
    m('M72', 'a request that was not sent is not listed apart', `notSent: left.filter((w) => w.notSent),`, `notSent: [],`, T.quiet),
    m('M73', 'notBlocked lists a request that was not sent', `result.notBlocked = grouped(facts.left);`, `result.notBlocked = grouped([...facts.left, ...notSent]);`, T.quiet),
    m('M74', 'the closing line [NOT_BLOCKED] counts a request that was not sent as one that went out', `left: [...beforeArming, ...afterWindow, ...escaped, ...released], notSent,`, `left: [...beforeArming, ...afterWindow, ...escaped, ...released, ...notSent], notSent,`, T.before),
    m('M75', 'the exit code is 1 for a request that was not sent', `const unsafe = facts.escaped.length > 0 || facts.released.length > 0 || lostNow;`, `const unsafe = facts.escaped.length > 0 || facts.released.length > 0 || facts.notSent.length > 0 || lostNow;`, T.quiet),
    m('M76', 'complete is false when a request was not sent', `if (escaped.length > 0) notCovered.push(`, `if (escaped.length > 0 || notSent.length > 0) notCovered.push(`, T.quiet),
    m('M77', 'the closing line [NOT_SENT] is not printed', `if (facts.notSent.length > 0) {\n                // (not an escape`, `if (false) {\n                // (not an escape`, T.quiet),
    m('M78', 'the reason of a request that was not sent is not told in the result', `why: [...new Set(membersOf(notSent, g).map((w) => w.notSent))].sort()`, `why: []`, T.quiet),
    // ---- the second review (2026-10-09): what the network stack says it SENDS, of a dedicated worker's request (F1), and the credit of a service worker (F3)
    m('M79', 'a dedicated worker\'s request is never taken to have been sent (its requestWillBeSentExtraInfo comes in its frame\'s session, not its own: the sending is not looked for there)', `sent: sentAt.has(w.raw),`, `sent: sentAt.has(w.raw) && w.via !== 'worker',`, T.f1s3),
    m('M80', 'the phase in which the network stack sent a dedicated worker\'s request is not read: one the page started before arming and the browser sent while armed is called beforeArming', `w.sentPhase = last ? sentAt.get(w.raw) : undefined;`, `w.sentPhase = last && w.via !== 'worker' ? sentAt.get(w.raw) : undefined;`, T.f1),
    m('M81', 'the sending of a request is kept only when it is reported in the tab\'s own session: a frame\'s (and a worker\'s, in its frame\'s) is lost', `conn.on('Network.requestWillBeSentExtraInfo', (p) => { sentAt.set(p.requestId, state.phase); });`, `conn.on('Network.requestWillBeSentExtraInfo', (p, sid) => { if (!sid) sentAt.set(p.requestId, state.phase); });`, T.f1frame),
    m('M82', 'a dedicated worker that bypassed service workers when it made the request may still have had it taken over by one: its escape is explained away by a service worker\'s write of the same address', `                if (w.via === 'worker' && w.bypassing) continue;\n`, ``, T.f3),
    m('M83', 'whether the worker\'s session bypassed service workers when the request was reported is not recorded', `bypassing: ofWorker && children.get(sid)?.bypass === true,`, `bypassing: false,`, T.f3),
    // ---- --block <text> fails the CORS preflight of a match (it is a request of its own, to the same address), and the run says that it did (the second review, M1 / F2)
    m('M84', 'a --block text does not fail an OPTIONS: the preflight of a request that matches goes on again (the first fix\'s option A), and the request behind it reaches the pause instead of being stopped before it', `    if (pattern) return { action: 'fail', reason: 'pattern', pattern };`, `    if (pattern && method !== 'OPTIONS') return { action: 'fail', reason: 'pattern', pattern };`, T.pause),
    m('M85', 'a preflight that this run failed is said to have failed by itself: the reason does not say that the run did it', `if (byThisRun) return \`its CORS preflight was failed by this run (`, `if (byThisRun) return \`its CORS preflight failed (`, T.blockFails),
    m('M86', 'the [NOT_SENT] line does not say that a preflight may have been failed by this run', `failed, was refused or was failed by this run (its own, seen by this run)`, `failed or was refused (its own, seen by this run)`, T.quiet),
    m('M87', 'the help of --block says that the preflight of a match goes on', `so it matches the text too and is failed: the request behind it is then`, `so it goes on: the request behind it is then`, T.help),
    m('M88', 'the note does not say that a preflight may have been failed by this run', `failed, or failed by this run: a --block text matched it)`, `or failed)`, T.quiet),
];

/**
 * @param {string[]} argv  the options of tools/w0-tools-mutants.mjs
 * @param {{ mutants?: object[] }} [deps] another table (tests); the command line passes none
 */
export async function main(argv, deps = {}) {
    return runMutants(argv, { mutants: deps.mutants ?? MUTANTS });
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
    try { process.exitCode = await main(process.argv.slice(2)); } catch (error) { console.error(String(error?.message ?? error)); process.exitCode = 2; }
}
