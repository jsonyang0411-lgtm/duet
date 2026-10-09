// Shared by the capture tests (not a test file: no ".test." in the name). Everything here is a stand-in: no browser, no network.
//
// `miniChrome` is a small model of Chrome's DevTools side, built from what a real Chrome was measured to do (tools/capture-e2e.mjs
// runs the same cases against a real one):
//   - a command is processed at once; its answer comes back after a round-trip delay, and events keep their order relative to answers ON THE WIRE — but
//     what Chrome did BEFORE it processed a command can still be reported AFTER that command's answer: measured in Chrome 154, a Fetch.requestPaused for a
//     request paused just before Fetch.enable {patterns: []} took effect arrived after the answer to it (25 of 74 storm rounds, 0.07 to 11.65 ms later; it was
//     released by a Fetch.disable that followed at once). A test says so with hooks.afterProcessed (it runs after the answer is queued) and pageSends({ forcePause });
//   - a request the page sends while a Fetch pattern matches it is paused, and its event follows the network event;
//   - a paused request that is still unanswered when Fetch.disable arrives is RELEASED (it reaches the server), and
//     Fetch.failRequest after that fails with "Fetch domain is not enabled";
//   - Fetch.enable with `patterns: []` pauses nothing (patterns omitted: everything);
//   - a child target (an out-of-process iframe, a service worker) appears as Target.attachedToTarget with a sessionId once
//     Target.setAutoAttach {flatten} is on; with waitForDebuggerOnStart it does not run until Runtime.runIfWaitingForDebugger;
//     its commands and events carry the sessionId; a request paused in it is released when it detaches (measured for a navigation);
//     Target.setAutoAttach {autoAttach: false} detaches the direct children (see below); Fetch.enable on a dedicated worker's session is not a method;
//     Fetch.enable with a resource type Chrome does not know is an error ("Unknown resource type in fetch filter"; Chrome 154 accepts twelve names, KNOWN_TYPES),
//     so a typo in the list of types fails here instead of only in a real browser;
//   - Network.setBypassServiceWorker {bypass} needs Network.enable on the session (measured); with bypass on, a request a service worker controls is paused in the
//     page's own session like any other, with it off the page's request goes to the worker and is not paused there (`pageSends(..., { viaServiceWorker })`); what decides is the
//     bypass of the session that makes the request — a dedicated worker's own (measured: the page's does not reach it); `attachChild({ bypassFails })` makes it fail in one session;
//   - Target.setDiscoverTargets {discover: true} reports the windows the tab opens (`openWindow`, `closeWindow`) as targetCreated / targetInfoChanged / targetDestroyed,
//     also ones that close again;
//   - closing the connection releases what is paused (measured), and Target.setAutoAttach {autoAttach: false} detaches only the direct children (a child with
//     `nestedIn` stays attached and keeps its paused requests until the tool disables Fetch in its session itself);
//   - a child that waits for the debugger (created after auto-attach was turned on) reports an EMPTY url in its targetInfo; one that existed before reports it;
//   - a request with a huge body: the event Chrome sends when it pauses it carries the body twice (base64 and text, so about 7/3 of a text body's size), and Chrome's DevTools
//     server drops a message over 256 MiB (measured: its log says "Too large write data is pending"): the request is held, never reported, and released when the interception ends
//     (`pageSends(..., { bodySize })` above 256 MiB / (7/3), about 110 MiB of text); a smaller one is paused like the rest, even when its event is over the 128 MiB that Node's
//     built-in WebSocket takes (the first versions lost the connection at 56 MiB of text; a run that intercepts uses the client of src/ws-client.mjs);
//   - a service worker that a page navigation started ignores the interception of its own requests although Fetch.enable succeeded in its session
//     (`attachChild({ ignoresFetch: true })`, measured);
//   - a service worker that starts for its INSTALLATION answers no command until it runs: Network.enable in its session stayed unanswered while the worker waited for the debugger
//     (measured, Chrome 154: `attachChild({ holdsCommands: true })`), so a tool that waits for that answer before it lets the worker run waits for ever;
//   - Emulation.setScriptExecutionDisabled is accepted on a page's and a frame's session (`scriptsOffError` makes it fail; the model does not police what a page sends after it —
//     measured: the pagehide and unload handlers of a page whose scripts were switched off still ran when it was navigated away);
//   - a cross-origin request that needs a CORS preflight: the preflight is a request of its own (an OPTIONS of type Other whose initiator names the request), paused as XHR by a
//     write-type pattern and let go on by the tool (a read), and Chrome runs it BEFORE the request reaches the interception; a request whose preflight does not succeed is neither
//     paused nor sent, and the network layer says why (Network.loadingFailed: a Preflight… CORS error, the preflight's own network error, or canceled) — `pageSends(..., { preflight })`,
//     measured in Chrome 154; a request that is not paused is sent, and the network stack says so (`sentInfo`: requestWillBeSentExtraInfo; `answer`: responseReceived). The two are not
//     reported in the same session for a DEDICATED WORKER's request (measured, headless Chrome 154.0.8037.99, a probe of 2026-10-10 and the e2e row worker-preflight-across-arming: the
//     worker's own session reports the request, its answer (responseReceived) and its failure, but requestWillBeSentExtraInfo — and responseReceivedExtraInfo — come in the session of the
//     frame that made the worker, under the worker's request id, as its preflight and the pause do): `networkSends` and `sentInfo` route it so;
//   - Page.navigate is answered at once and cancels what the page has paused and not answered yet (measured: the answer then fails with "Invalid InterceptionId"; nothing of it is
//     released). What the page's handlers send as it goes is the test's business (hooks.afterProcessed on 'Page.navigate' and pageSends). `hang: ['Page.navigate']` is a navigation that
//     is never answered — a prompt for leaving the page that nobody answers (measured: beforeunload after a click); 'Page.navigate@S1' only in the session S1; `navigateErrorText` answers
//     with an errorText. A frame's own Page.navigate (its session) cancels nothing of the page's.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main } from '../src/cli.mjs';

export const OUT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-capture-'));
// The per-tab lock files of the runs in this process: never the shared temp directory (test files run in parallel processes and all use the same tab id).
export const LOCK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-capture-locks-'));
export const TAB = 'ABCDEF1234567890ABCDEF1234567890';
/** The largest message Chrome's DevTools server sends (its write buffer: measured, 268435456 bytes). */
export const CHROME_MAX_MESSAGE = 256 * 1024 * 1024;
export const URL_ = (p) => `https://fxg.jinritemai.com${p}`;
const READ = ['GET', 'HEAD', 'OPTIONS'];
// The resource types Chrome 154 accepts in a Fetch.enable pattern, each name sent alone to a real Chrome 154 (headless, 2026-09): these twelve. It REJECTS TextTrack,
// Prefetch, WebSocket, Manifest, SignedExchange, Preflight and FedCM ("Unknown resource type in fetch filter") although the protocol lists most of them.
export const KNOWN_TYPES = new Set(['Document', 'Stylesheet', 'Image', 'Media', 'Font', 'Script', 'XHR', 'Fetch', 'EventSource', 'Ping', 'CSPViolationReport', 'Other']);

/** A Fetch.enable URL pattern as a RegExp: "*" any run, "?" one character, a backslash makes the next character literal. */
export function glob(g = '*') {
    let out = '^';
    for (let i = 0; i < g.length; i += 1) {
        let c = g[i];
        let literal = false;
        if (c === '\\') { c = g[i += 1] ?? ''; literal = true; }
        if (!literal && c === '*') out += '.*';
        else if (!literal && c === '?') out += '.';
        else out += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
    return new RegExp(`${out}$`);
}

export function miniChrome({ latencyMs = 3, targetInfos = [], tab = null, controller = null, autoAttachError = null, discoverError = null, bypassError = null, hang = [], scriptsOffError = null, navigateErrorText = null } = {}) {
    const handlers = new Map();
    const sent = [];
    const outbox = [];
    let pumping = false;
    const wsClose = [];
    // `silent`: request ids whose answer (to failRequest / fulfillRequest / continueRequest) never comes back although Chrome processed it;
    // `slow`: request id -> ms the answer takes (the connection keeps its order for everything else: this is a stand-in for an answer that is late)
    const newState = (extra = {}) => ({ enabled: false, disabled: false, patterns: null, paused: new Map(), failFor: new Set(), silent: new Set(), slow: new Map(), networkEnabled: false, bypassSw: false, ...extra });
    // `chrome` is the page's own session; `chrome.children` holds the attached child targets, by sessionId.
    const chrome = Object.assign(newState(), { released: [], leftBrowser: [], answeredAfterDisable: [], children: new Map(), autoAttach: null, discover: false, gone: [], navigations: [], cancelled: [] });
    const windows = new Map(); // targetId -> targetInfo of the windows the tab opened (openWindow)
    const wait = (ms) => new Promise((r) => (ms > 0 ? setTimeout(r, ms) : setImmediate(r)));
    /** Nothing more will happen without a new input: no command is being answered, no event is queued (three quiet turns in a row). */
    const idle = async () => {
        for (let quiet = 0; quiet < 3;) {
            await new Promise((r) => setImmediate(r));
            if (pumping || outbox.length > 0) quiet = 0; else quiet += 1;
        }
    };
    async function pump() {
        if (pumping) return;
        pumping = true;
        while (outbox.length) {
            const e = outbox.shift();
            if (e.kind === 'response') {
                await wait(latencyMs);
                e.settle();
                // an event read in the same chunk as the answer runs before the code that awaited the answer
                while (outbox.length && outbox[0].sameChunk) { const n = outbox.shift(); handlers.get(n.event)?.(n.params, n.sessionId); }
            } else {
                await wait(0);
                handlers.get(e.event)?.(e.params, e.sessionId);
            }
        }
        pumping = false;
    }
    const matches = (st, type, url) => st.enabled && (st.patterns === null
        || st.patterns.some((p) => (p.resourceType === undefined || p.resourceType === type) && glob(p.urlPattern).test(url)));
    const hooks = {};
    // `front`: the event reaches the tool before the answers that are still on their way (the network layer and the interception layer are separate paths)
    const emitEvent = (event, params, sessionId, sameChunk = false, front = false) => { (front ? outbox.unshift.bind(outbox) : outbox.push.bind(outbox))({ kind: 'event', sameChunk, event, params, ...(sessionId ? { sessionId } : {}) }); pump(); };
    const label = (sid, id) => (sid ? `${sid}/${id}` : id);
    const letGo = (st, sid) => {
        const goes = [];
        for (const [id, info] of st.paused) { chrome.released.push(label(sid, id)); if (!READ.includes(info.method)) chrome.leftBrowser.push(label(sid, id)); if (info.onContinue) goes.push(info.onContinue); }
        st.paused.clear();
        // (a preflight that is let go reaches the server: what becomes of the request behind it follows)
        for (const go of goes) go();
    };
    /** A child target goes away (its frame navigated or was removed): what it had paused is released (measured for a navigation). */
    function detachChild(sid) {
        const st = chrome.children.get(sid);
        if (!st) return;
        letGo(st, sid);
        chrome.children.delete(sid);
        chrome.gone.push(sid);
        emitEvent('Target.detachedFromTarget', { sessionId: sid });
    }
    const conn = {
        closed: false,
        ws: { addEventListener: (ev, fn) => { if (ev === 'close') wsClose.push(fn); } },
        on: (event, fn) => { handlers.set(event, fn); return () => handlers.delete(event); },
        send(method, params = {}, opts) {
            const sid = opts?.sessionId;
            sent.push({ method, params, ...(sid ? { sessionId: sid } : {}), ...(opts?.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}) });
            if (conn.closed) return Promise.reject(Object.assign(new Error(`[CDP_CLOSED] the DevTools connection is closed (${method})`), { code: 'CDP_CLOSED' }));
            const st = sid ? chrome.children.get(sid) : chrome;
            let value = {};
            let error = null;
            let after = null; // what follows the answer on the wire (the request behind a preflight that was answered)
            if (method === 'Target.detachFromTarget') {
                if (chrome.children.has(params.sessionId)) { chrome.children.get(params.sessionId).detachedByTool = true; detachChild(params.sessionId); }
            } else if (!st) error = new Error(`${method}: Session with given id not found.`);
            else {
                switch (method) {
                    case 'Fetch.enable':
                        if (st.kind === 'worker') { error = new Error("Fetch.enable: 'Fetch.enable' wasn't found"); break; }
                        if (st.enableFails) { error = new Error('Fetch.enable: it did not work here'); break; }
                        { const unknown = (params.patterns ?? []).find((p) => p.resourceType !== undefined && !KNOWN_TYPES.has(p.resourceType)); if (unknown) { error = new Error(`[CDP_ERROR] Fetch.enable: Unknown resource type in fetch filter: '${unknown.resourceType}'`); break; } }
                        st.enabled = true; st.disabled = false; st.patterns = params.patterns ?? null; break;
                    case 'Fetch.disable': letGo(st, sid); st.enabled = false; st.disabled = true; break;
                    case 'Network.enable': st.networkEnabled = true; break;
                    case 'Network.disable': st.networkEnabled = false; break;
                    case 'Network.setBypassServiceWorker':
                        if (bypassError || st.bypassFails) { error = new Error(`Network.setBypassServiceWorker: ${bypassError ?? st.bypassFails}`); break; }
                        if (!st.networkEnabled) { error = new Error('[CDP_ERROR] Network.setBypassServiceWorker: Network agent is not enabled on this session'); break; }
                        st.bypassSw = Boolean(params.bypass); break;
                    case 'Fetch.failRequest': case 'Fetch.fulfillRequest': case 'Fetch.continueRequest':
                        if (st.failFor.has(params.requestId)) error = new Error(`${method}: Invalid InterceptionId.`);
                        else if (!st.paused.has(params.requestId)) {
                            error = new Error(`[CDP_ERROR] ${method}: ${st.disabled ? 'Fetch domain is not enabled' : 'Invalid InterceptionId.'}`);
                            if (st.disabled) chrome.answeredAfterDisable.push(label(sid, params.requestId));
                        } else {
                            // a continued write is a write that left the browser
                            const info = st.paused.get(params.requestId);
                            if (method === 'Fetch.continueRequest' && !READ.includes(info.method)) chrome.leftBrowser.push(label(sid, params.requestId));
                            st.paused.delete(params.requestId);
                            // a CORS preflight that was let go reaches the server, and the request behind it goes on or not by what the server answers; one that was failed keeps that request from ever being sent
                            if (method === 'Fetch.continueRequest') after = info.onContinue ?? null; else if (method === 'Fetch.failRequest') after = info.onFail ?? null;
                        }
                        break;
                    case 'Target.getTargets': {
                        const listed = typeof targetInfos === 'function' ? targetInfos() : targetInfos;
                        // (a running service worker that is attached is a target Chrome lists)
                        const running = [...chrome.children.values()].filter((c) => c.kind === 'service_worker' && !listed.some((ti) => ti.targetId === c.targetId)).map((c) => ({ targetId: c.targetId, type: 'service_worker', url: c.url }));
                        value = { targetInfos: [...listed, ...running, ...windows.values()] };
                        break;
                    }
                    case 'Target.setDiscoverTargets':
                        if (sid) break;
                        if (discoverError) { error = new Error(`Target.setDiscoverTargets: ${discoverError}`); break; }
                        chrome.discover = Boolean(params.discover); break;
                    case 'Emulation.setScriptExecutionDisabled':
                        if (scriptsOffError) { error = new Error(`Emulation.setScriptExecutionDisabled: ${scriptsOffError}`); break; }
                        st.scriptsOff = Boolean(params.value); break;
                    case 'Page.navigate':
                        chrome.navigations.push(params.url);
                        if (navigateErrorText) { value = { frameId: 'F1', errorText: navigateErrorText }; break; }
                        // a navigation cancels what the page has paused and not answered yet (measured); nothing of it is released
                        if (!sid) for (const id of [...chrome.paused.keys()]) { chrome.cancelled.push(id); chrome.paused.delete(id); }
                        value = { frameId: 'F1', loaderId: 'L1' };
                        break;
                    case 'Runtime.evaluate': value = { result: { value: controller } }; break;
                    case 'Runtime.runIfWaitingForDebugger':
                        st.resumed = true;
                        for (const settle of st.heldAnswers ?? []) outbox.push({ kind: 'response', settle });
                        st.heldAnswers = [];
                        break;
                    case 'Target.setAutoAttach':
                        if (sid) { st.nested = params.autoAttach; break; }
                        if (autoAttachError) { error = new Error(`Target.setAutoAttach: ${autoAttachError}`); break; }
                        chrome.autoAttach = params.autoAttach ? { ...params } : null;
                        // (only the direct children: a child of a child stays attached, with what it had paused)
                        if (!params.autoAttach) for (const [child, cst] of [...chrome.children]) if (!cst.nestedIn) detachChild(child);
                        break;
                    default: break;
                }
            }
            const rid = params.requestId;
            let p;
            if (hang.includes(method) || (sid && hang.includes(`${method}@${sid}`))) p = new Promise(() => {});
            else if (st?.holdsCommands && st.waiting && !st.resumed && method !== 'Runtime.runIfWaitingForDebugger') {
                // (answered once the worker has been let run; the command itself was processed, in order, as Chrome did)
                p = new Promise((resolve, reject) => { (st.heldAnswers ??= []).push(() => (error ? reject(error) : resolve(value))); });
            } else if (st?.silent.has(rid) && /^Fetch\.(fail|fulfill|continue)Request$/.test(method)) p = new Promise(() => {});
            else if (st?.slow.has(rid) && /^Fetch\.(fail|fulfill|continue)Request$/.test(method)) p = new Promise((resolve, reject) => { setTimeout(() => (error ? reject(error) : resolve(value)), st.slow.get(rid)); });
            else p = new Promise((resolve, reject) => { outbox.push({ kind: 'response', settle: () => (error ? reject(error) : resolve(value)) }); });
            // what the page does once Chrome has processed the command goes on the wire after the answer, or in front of it with `front`
            after?.();
            hooks.afterProcessed?.(method, params, sid);
            pump();
            return p;
        },
        // closing the connection (the tool's own t.close(), or the page's side going away) is what the websocket's 'close' event is for
        // (measured: what is paused when the connection closes is released, in the page's session and in every child's)
        close() { if (conn.closed) return; conn.closed = true; letGo(chrome); for (const [csid, cst] of chrome.children) letGo(cst, csid); for (const f of wsClose) f(); },
    };
    /** The page (or a child) sends a request: the network layer reports it; if a Fetch pattern matches it (unless `noPause`) it is paused and reported too. */
    /**
     * `session`: whose network layer reports it (a child's, or the page's). `pauseIn`: whose Fetch interception pauses it — a dedicated worker's request is reported in
     * the worker's own session but paused in the session of the frame that made the worker (measured), so `{ session: 'W1', pauseIn: null }`; default: the same session.
     * `viaServiceWorker`: a service worker controls the page: unless the session bypasses service workers the request goes to the worker (reported, not paused, not yet
     * out of the browser). `forcePause`: Chrome paused it before it applied a narrowing — paused whatever the patterns are now (its event still follows what is queued).
     * `preflight`: a cross-origin request that needs a CORS preflight (a JSON content type, a custom header). Measured, Chrome 154: the preflight is a request of its own — an
     * OPTIONS the network layer reports as type Other with initiator { type: 'preflight', requestId: <the request's id> }, in the session that pauses the request (a dedicated
     * worker's preflight is reported in its frame's session); a pattern that matches it pauses it as resourceType XHR — with the headers Access-Control-Request-Method (and -Headers) and
     * Origin, and no body — and Chrome runs it BEFORE the request reaches the interception. What the tool does with the paused preflight decides: let go on, it reaches the server and
     * what the server answers decides the request; failed (a --block text matches it), it fails with ERR_BLOCKED_BY_CLIENT (blockedReason inspector) and the request behind it fails
     * with ERR_BLOCKED_BY_CLIENT (blockedReason other) without ever being paused or sent. The server's answer: 'ok': 204 (finished), the request then goes on to the interception like any
     * other; 'refused': 403 without CORS headers (finished, not failed), the request fails with a Preflight… CORS error; 'header-refused': 204 that does not allow a header of the
     * request (finished, not failed), the request fails with HeaderDisallowedByPreflightResponse; 'unreachable': the preflight FAILS at the network level, the request fails with the same
     * error and no CORS status; 'redirected': the preflight FAILS (ERR_INVALID_REDIRECT), the request fails with PreflightDisallowedRedirect; 'abandoned': the page gives the request up
     * while its preflight waits for an answer (the request fails, canceled; the preflight reports nothing more). In all but 'ok' the request is neither paused nor sent.
     * `preflightHeaders: false`: the paused preflight carries none of those headers (a preflight the tool cannot recognise by them). `preflightFirst`: the paused event of the preflight comes
     * BEFORE its Network.requestWillBeSent (measured: it does, now and then). `preflightSession`: the session that reports the preflight (default: the one that pauses the request).
     * `preflightSilent`: when the tool fails the preflight, the network layer does not report the preflight's failure (the request's own is still reported).
     * `sentInfo` / `answer`: a request that is NOT paused leaves the browser, and the network stack says so in the session that reported it (measured: Network.requestWillBeSentExtraInfo
     * when it sends it, Network.responseReceived with the status of the answer). `held`: the request is reported and waits (for its preflight, say): it is neither paused nor sent until `networkSends`.
     */
    function pageSends(id, method, url, { type = 'XHR', fetchType = type, extra = {}, sameChunk = false, redirectResponse, noPause = false, session, pauseIn, front = false, viaServiceWorker = false, forcePause = false, bodySize = 0, preflight = null, preflightHeaders = true, preflightFirst = false, preflightSession, preflightSilent = false, sentInfo = false, answer = null, held = false } = {}) {
        const st = session ? chrome.children.get(session) : chrome;
        if (!st) throw new Error(`no such session ${session}`);
        if (session && st.waiting && !st.resumed) throw new Error(`the child ${session} is still waiting for the debugger: it cannot send anything`);
        const pauseSession = pauseIn === undefined ? session : (pauseIn ?? undefined);
        const pst = pauseSession ? chrome.children.get(pauseSession) : chrome;
        if (!pst) throw new Error(`no such session ${pauseSession}`);
        emitEvent('Network.requestWillBeSent', { requestId: id, type, ...(redirectResponse ? { redirectResponse } : {}), request: { method, url, headers: {}, ...extra } }, session, sameChunk, front);
        // what happens to the request once its preflight (if any) allows it: the part of the model that was always here
        const proceed = () => {
            if (held) return; // (reported, and waiting for something the test says later — networkSends: it is neither paused nor sent yet)
            // (the session that MAKES the request decides: a dedicated worker's own bypass, not its frame's — measured, Chrome 154: the page's bypass does not reach a worker's requests)
            if (viaServiceWorker && !st.bypassSw) return; // the worker's fetch handler has it now
            if (bodySize * (7 / 3) > CHROME_MAX_MESSAGE) { // Chrome drops the event: the request is held (as if paused, nobody told) and goes when the interception ends (see the header)
                pst.paused.set(`fetch-${id}`, { method });
                return;
            }
            const notPausable = pst.ignoresFetch === true; // (measured, see the header)
            if (forcePause || (!noPause && !notPausable && matches(pst, fetchType, url))) {
                pst.paused.set(`fetch-${id}`, { method });
                emitEvent('Fetch.requestPaused', { requestId: `fetch-${id}`, networkId: id, resourceType: fetchType, request: { method, url, headers: { Cookie: 'SECRET-COOKIE' }, ...extra } }, pauseSession, sameChunk);
            } else {
                chrome.leftBrowser.push(label(pauseSession, id));
                if (sentInfo) emitEvent('Network.requestWillBeSentExtraInfo', { requestId: id, headers: {}, associatedCookies: [] }, sentInfoSession(st, session, pauseSession));
                if (answer !== null) emitEvent('Network.responseReceived', { requestId: id, type, response: { status: answer, url } }, session);
            }
        };
        if (!preflight) { proceed(); return; }
        const pfId = `pf-${id}`;
        const pfSession = preflightSession === undefined ? pauseSession : (preflightSession ?? undefined);
        const pfRequest = { method: 'OPTIONS', url, headers: preflightHeaders ? { 'Access-Control-Request-Method': method, 'Access-Control-Request-Headers': 'content-type,x-mcs-appkey', Origin: 'https://fxg.jinritemai.com' } : {} };
        const announce = () => emitEvent('Network.requestWillBeSent', { requestId: pfId, type: 'Other', initiator: { type: 'preflight', requestId: id }, request: pfRequest }, pfSession);
        const fail = (errorText, more = {}) => emitEvent('Network.loadingFailed', { requestId: id, type, errorText, canceled: false, ...more }, session);
        const answered = (status) => {
            emitEvent('Network.requestWillBeSentExtraInfo', { requestId: pfId, headers: {}, associatedCookies: [] }, pfSession);
            emitEvent('Network.responseReceived', { requestId: pfId, type: 'Preflight', response: { status, url } }, pfSession);
            emitEvent('Network.loadingFinished', { requestId: pfId }, pfSession);
        };
        // the preflight reached the server (or never needed to be let go): what it answers decides the request
        const reachesServer = () => {
            if (preflight === 'refused') { answered(403); fail('net::ERR_FAILED', { corsErrorStatus: { corsError: 'PreflightMissingAllowOriginHeader', failedParameter: '' } }); return; }
            if (preflight === 'header-refused') { answered(204); fail('net::ERR_FAILED', { corsErrorStatus: { corsError: 'HeaderDisallowedByPreflightResponse', failedParameter: 'x-mcs-appkey' } }); return; }
            if (preflight === 'unreachable') {
                emitEvent('Network.loadingFailed', { requestId: pfId, type: 'Preflight', errorText: 'net::ERR_CONNECTION_REFUSED', canceled: false }, pfSession);
                fail('net::ERR_CONNECTION_REFUSED');
                return;
            }
            if (preflight === 'redirected') {
                emitEvent('Network.loadingFailed', { requestId: pfId, type: 'Preflight', errorText: 'net::ERR_INVALID_REDIRECT', canceled: false }, pfSession);
                fail('net::ERR_FAILED', { corsErrorStatus: { corsError: 'PreflightDisallowedRedirect', failedParameter: '' } });
                return;
            }
            if (preflight === 'abandoned') { fail('net::ERR_ABORTED', { canceled: true }); return; }
            answered(204);
            proceed();
        };
        // the tool failed the paused preflight: it never reaches the server, and the request behind it is neither paused nor sent
        const blockedByTool = () => {
            if (!preflightSilent) emitEvent('Network.loadingFailed', { requestId: pfId, type: 'Preflight', errorText: 'net::ERR_BLOCKED_BY_CLIENT', canceled: false, blockedReason: 'inspector' }, pfSession);
            fail('net::ERR_BLOCKED_BY_CLIENT', { blockedReason: 'other' });
        };
        const pausedEvent = () => emitEvent('Fetch.requestPaused', { requestId: `fetch-${pfId}`, networkId: pfId, resourceType: fetchType, request: pfRequest }, pauseSession);
        if (matches(pst, fetchType, url)) {
            // (measured: the order of the two events varies)
            pst.paused.set(`fetch-${pfId}`, { method: 'OPTIONS', onContinue: reachesServer, onFail: blockedByTool });
            if (preflightFirst) { pausedEvent(); announce(); } else { announce(); pausedEvent(); }
            return;
        }
        announce();
        reachesServer();
    }
    /**
     * The session in which requestWillBeSentExtraInfo (the network stack says it SENDS the request) is reported: the session that reported the request — except for a dedicated worker's
     * request, whose ExtraInfo comes in the session of the frame that made the worker (`pauseSession`, the one that pauses it), under the worker's own request id. Measured, headless Chrome 154.0.8037.99.
     */
    const sentInfoSession = (st, session, pauseSession) => (st.kind === 'worker' ? pauseSession : session);
    /**
     * The network stack sends a request that was reported earlier and had not been sent yet — one that waited for its CORS preflight, which was answered only now. It leaves the browser
     * unpaused (the interception was not on when the page started it, or did not see it), and the network stack says so: requestWillBeSentExtraInfo (see sentInfoSession) and, with `answer`,
     * responseReceived with that status in the session that reported the request. `session` / `pauseIn` as in pageSends.
     */
    function networkSends(id, { session, pauseIn, answer = null, type = 'XHR', url = '' } = {}) {
        const st = session ? chrome.children.get(session) : chrome;
        if (!st) throw new Error(`no such session ${session}`);
        const pauseSession = pauseIn === undefined ? session : (pauseIn ?? undefined);
        chrome.leftBrowser.push(label(pauseSession, id));
        emitEvent('Network.requestWillBeSentExtraInfo', { requestId: id, headers: {}, associatedCookies: [] }, sentInfoSession(st, session, pauseSession));
        if (answer !== null) emitEvent('Network.responseReceived', { requestId: id, type, response: { status: answer, url } }, session);
    }
    /** The tab opens a window (a popup): a target of its own; with Target.setDiscoverTargets on, the tool is told. */
    function openWindow({ targetId, url = 'about:blank', openerId = tab?.targetId ?? TAB } = {}) {
        const info = { targetId, type: 'page', url, openerId, attached: false, canAccessOpener: true };
        windows.set(targetId, info);
        if (chrome.discover) emitEvent('Target.targetCreated', { targetInfo: info });
        return info;
    }
    function navigateWindow(targetId, url) {
        const info = windows.get(targetId);
        if (!info) return;
        info.url = url;
        if (chrome.discover) emitEvent('Target.targetInfoChanged', { targetInfo: info });
    }
    function closeWindow(targetId) {
        windows.delete(targetId);
        if (chrome.discover) emitEvent('Target.targetDestroyed', { targetId });
    }
    /**
     * A child target appears (only when the tool turned auto-attach on): the tool gets Target.attachedToTarget and, with `waiting`, the child
     * does not run until Runtime.runIfWaitingForDebugger. Returns { sessionId, pageSends } for what the child sends afterwards.
     */
    function attachChild({ sessionId, kind = 'iframe', url = 'https://other.example.com/frame', targetId = `T-${sessionId}`, waiting = true, enableFails = false, nestedIn, ignoresFetch = false, holdsCommands = false, bypassFails = null } = {}) {
        if (!chrome.autoAttach) return null;
        chrome.children.set(sessionId, Object.assign(newState(), { kind, url, targetId, waiting, resumed: !waiting, enableFails, nestedIn, ignoresFetch, holdsCommands, bypassFails }));
        // (measured: a child that waits for the debugger reports an empty url — it has not navigated yet; one that already existed reports its own)
        emitEvent('Target.attachedToTarget', { sessionId, targetInfo: { targetId, type: kind, url: waiting ? '' : url }, waitingForDebugger: waiting }, nestedIn);
        const st = chrome.children.get(sessionId);
        return {
            sessionId, state: st, pageSends: (id, method, u, o = {}) => pageSends(id, method, u, { ...o, session: sessionId }),
            /** Resolves once the tool has let the child run (it waits for the debugger until then). */
            ready: async () => { for (let i = 0; i < 1500 && st.waiting && !st.resumed; i += 1) await wait(2); },
        };
    }
    const transport = {
        conn, async connect() { return this; }, close() { conn.close(); }, async closeCreatedTab() { conn.close(); },
        // --url: the page is opened in a tab of the tool's own, after `beforeNavigate` has attached
        async openFresh(url, { beforeNavigate } = {}) { if (beforeNavigate) await beforeNavigate(conn); return { page: new URL(url).origin + new URL(url).pathname, onLoginPage: false, sdk: {} }; },
        ...(tab ? { tab: { targetId: tab.targetId }, state: { href: tab.href }, siblings: tab.siblings ?? 0 } : {}),
        ...(tab?.origin ? { origin: tab.origin } : {}),
    };
    return {
        transport, conn, chrome, sent, hooks, pageSends, networkSends, attachChild, detachChild, emitEvent, openWindow, navigateWindow, closeWindow,
        calls: (m, sid) => sent.filter((s) => s.method === m && (sid === undefined || s.sessionId === sid)),
        closeWs: () => conn.close(),
        // "give the tool time to react": at least `ms`, and until the model has nothing left to deliver — so a machine under load cannot make a test look at half a reaction.
        // (An answer held back on purpose with `slow` or `silent` is not waited for.)
        wait: async (ms) => { await wait(ms); await idle(); },
    };
}

/**
 * Run `fn` with the temporary directory of this process (TMPDIR) pointing at a directory of its own, removed afterwards: a recovery copy (dy-capture-recovered-*.json) that the run
 * writes when its --out stops working lands there and not in the shared one, where the suite used to leave four of them on every run. (Tests of one file run one after another.)
 */
export async function withOwnTmpdir(fn) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-own-tmp-'));
    const saved = process.env.TMPDIR;
    process.env.TMPDIR = dir;
    try { return await fn(dir); } finally {
        if (saved === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = saved;
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

/** Run `capture` through the real dispatch with the stand-in page; `script[i]` runs instead of the i-th wait. */
export async function runCapture(argv, script, opts = {}) {
    const page = opts.page ?? miniChrome(opts);
    const err = [];
    const sleeps = [];
    let step = 0;
    let interruptHook = null;
    let stepError = null; // an assertion (or anything else) that fails inside a script step must fail the test, not only stop the run
    const file = path.join(OUT_DIR, `out-${Math.random().toString(36).slice(2)}.json`);
    opts.onFile?.(file);
    // (a test that names its own --out keeps it: the parser refuses two different values of one option, so the default is not added then — `file` stays unwritten, as it was when the
    // later --out won)
    const ownOut = argv.some((a) => a === '--out' || String(a).startsWith('--out='));
    const code = await main(['capture', '--site', 'fxg', ...(ownOut ? [] : ['--out', file]), ...argv], {
        stdout: { write() {} }, stderr: { write: (s) => { err.push(s); opts.onNote?.(s, file); } }, env: {},
        makeTransport: () => page.transport,
        sleep: async (ms) => { sleeps.push(ms); try { await script[step]?.(page, ms, { interrupt: () => interruptHook?.() }); } catch (err) { stepError ??= err; throw err; } step += 1; },
        onInterrupt: (fn) => { interruptHook = fn; return () => { interruptHook = null; }; },
        ...(opts.drainMs !== undefined ? { drainMs: opts.drainMs } : {}),
        // `--script`: a stand-in over the page driver ({ parseSteps, runSteps, tabFromConnection, actsOnPage }: what it lacks is the real one's), and how long a stop of the driver is waited for (default 1.5 s)
        ...(opts.pageDriver !== undefined ? { pageDriver: opts.pageDriver } : {}),
        ...(opts.driverStopMs !== undefined ? { driverStopMs: opts.driverStopMs } : {}),
        // how long the interrupt hook waits for the tab a --url run opened to be closed (default 1.2 s)
        ...(opts.closeTabMs !== undefined ? { closeTabMs: opts.closeTabMs } : {}),
        // leaving the tab a --url run opened: the most it takes in all (default 1.5 s) and the quiet moment after the page has gone (default 150 ms; the suite runs with 25 ms: the model delivers
        // what the page's handlers send within a few milliseconds of the answer to the navigation)
        ...(opts.leaveMs !== undefined ? { leaveMs: opts.leaveMs } : {}),
        leaveQuietMs: opts.leaveQuietMs ?? 25,
        // The quiet moment the run leaves after it narrows the interception is the production 40 ms unless a test asks for it (`quietMs`): 0 keeps the suite fast, and
        // the tests that are about the ordering guarantee say what they rely on.
        quietMs: opts.quietMs ?? 0,
        lockDir: opts.lockDir ?? LOCK_DIR,
    });
    // (the run reports such an error as its own failure and returns a code; without this the checks inside the step would be skipped and the test would pass)
    if (stepError) throw stepError;
    return { code, err: err.join(''), page, sleeps, result: fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null, file };
}

/**
 * A scenario whose assertions compare real time with a bound (an elapsed time below a limit, events spaced by less than a quiet moment) fails when the whole machine stalls for
 * seconds — a loaded CI, several agents at once (seen in the stress loops: a burst in which every copy of the suite failed the same three tests). The scenario is run again, up to
 * `attempts` times; a real defect fails every attempt, a stall does not. Only for scenarios that build everything they use inside the function.
 */
export async function steady(attempts, scenario) {
    let last;
    for (let i = 1; i <= attempts; i += 1) {
        try { return await scenario(i); } catch (err) { last = err; }
    }
    throw last;
}

/** The smallest stand-in: every command answers {} at once (or rejects, as `reject[method]` says); the test emits the events. */
export function fakePage({ reject = {} } = {}) {
    const handlers = new Map();
    const sent = [];
    const conn = {
        on: (event, fn) => { handlers.set(event, fn); return () => handlers.delete(event); },
        async send(method, params) {
            sent.push({ method, params });
            if (reject[method]) throw new Error(reject[method]);
            return {};
        },
        close() {},
    };
    const emit = (event, params, sessionId) => handlers.get(event)?.(params, sessionId);
    return { transport: { conn, async connect() { return this; }, close() {}, async closeCreatedTab() {} }, conn, sent, emit, calls: (m) => sent.filter((s) => s.method === m) };
}
export const will = (id, method, url, extra = {}) => ({ requestId: id, type: 'XHR', request: { method, url, headers: {}, ...extra } });
export const paused = (netId, method, url, extra = {}) => ({ requestId: `fetch-${netId}`, networkId: netId, resourceType: 'XHR', request: { method, url, headers: {}, ...extra } });
