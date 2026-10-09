// `capture`: record the requests a site page sends while someone operates it — the reverse-engineering tool.
//
// By default only names are kept: method, host, path, query parameter names, body field names, request
// header names, HTTP status. Values (full URLs, bodies, answers) are written only with --with-values, and
// only to the --out file, never to the terminal: they can carry account ids, tokens and business numbers.
//
// `--script <file>` drives the tab a --url run opened with the page driver (src/page-driver.mjs), once the interception is armed and confirmed — every script needs --block-writes and --out, whatever
// its steps (S2-01): what is checked before the browser is touched, the rule that stops a logout and the record of the driver are in src/capture-script.mjs; the order in which the run starts it and
// stops it is in run() below.

import fs from 'node:fs';
import { positiveInt, requireOption } from '../args.mjs';
import { sleep } from '../cdp.mjs';
import { WEBSOCKET_KIND, driverRecord, logoutRequest, oneLine, prepareScript, scriptRefusal } from '../capture-script.mjs';
import { usageError } from '../errors.mjs';
import { HOOK_MS, onInterrupt } from '../interrupt.mjs';
import { insideGitTree, outProblem, probeOut, writePrivate, writeRecording } from '../out-file.mjs';
import * as pageDriver from '../page-driver.mjs';
import { redactUrl, withoutCredentials } from '../redact.mjs';
import { getSite, isLoginUrl, logoutPage, pathOnly } from '../sites.mjs';
import { acquireTabLock } from '../tab-lock.mjs';
import { PageTransport } from '../transport.mjs';
import { transportOptions } from './request-options.mjs';

export { outProblem };

export const options = {
    site: { type: 'string' },
    seconds: { type: 'string' },
    filter: { type: 'string' },
    reload: { type: 'boolean' },
    url: { type: 'string' },
    'keep-tab': { type: 'boolean' },
    'allow-logout-page': { type: 'boolean' },
    'with-values': { type: 'boolean' },
    'all-types': { type: 'boolean' },
    'no-open': { type: 'boolean' },
    'login-page': { type: 'boolean' },
    block: { type: 'list' },
    'block-writes': { type: 'boolean' },
    'arm-after': { type: 'string' },
    script: { type: 'string' },
    'script-despite-uncovered': { type: 'boolean' },
    out: { type: 'string' },
};

// One day: a timer cannot count much beyond 24.8 days (a larger number wraps to 1 ms), and a window that long is not what the tool is for.
const MAX_SECONDS = 86_400;

export const help = `dy capture — record what a site page requests while it is being used

  --site <id>        site whose tab to watch (required)
  --seconds <n>      how long to record (default 30; at most ${MAX_SECONDS})
  --filter <text>    keep only requests whose URL contains this text
  --reload           reload the tab first, to capture what the page loads by itself. A tab that shows the result of a form POST sends that POST
                     again when it is reloaded (Chrome asks no question): use --reload on a page that was loaded with GET. Not with --block-writes:
                     it is refused (the reload comes before anything is intercepted).
  --url <page>       instead of watching an existing tab, open this page (path or URL on the site) in a
                     new background tab with capture already on, record, then close that tab
  --keep-tab         with --url: leave the new tab open afterwards (it is not frozen or left: the page stays as it is, with the interception off)
  --allow-logout-page  open a page listed in LOGOUT_PAGES (seen to log the session out) anyway
  --all-types        keep every request type, not only XHR/Fetch
  --with-values      also keep full URLs, request bodies and answers (needs --out; values never go to stdout)
  --no-open          do not open a background tab when the site has none open
  --login-page       watch a tab sitting on the site's login page
  --block <text>     intercept requests whose URL contains this text BEFORE they leave the browser: record them (needs --out) and
                     fail them (a navigation, i.e. a form post, is answered 204 and the page stays), so those requests do not reach the
                     platform — unless the connection to the tab drops or the body is too big (see --block-writes). Repeatable. For learning
                     what a write sends. It holds only requests that match, sent by the one tab this command is attached to, while it runs:
                     a save that sends another path, is made in another tab or window, goes through a service worker, or comes after the
                     command ends, still reaches the platform. Non-GET requests the tab sent that did not match are listed as notBlocked.
                     A request counts as intercepted only once the browser confirmed the failure ([BLOCKED]); one it could not fail is
                     [RELEASED] (also in notBlocked, exit 1). Changed since the first version of --block: a matching form post is answered
                     204 (it used to be failed, which replaced the page with an error page and lost its state); the values of
                     credential-named query parameters and headers are dropped from the recording (rule below); the exit code is 1 when a
                     matching request was not paused, could not be failed or the connection was lost (it used to stay 0); every entry of
                     blockedRaw has answered and reason (and postDataBytes when the body came as bytes). A matching request that needs a CORS preflight (a request to another origin with a JSON content type or a custom header)
                     reaches the interception only after its preflight succeeded. The preflight is a request of its own — an OPTIONS to the same address — so it matches the text too and is failed: the request behind it is then
                     never sent, and never recorded, because the interception never sees it (its body stays unknown: --block-writes lets the preflight, a read, go on and pauses and records the request after it — but a text given
                     with it still fails the matching preflight). The run lists a request like that in notSent, not as an escape, with the reason that it failed the preflight, only when all four signals of --block-writes hold
                     (below); anything else of it that was not paused is an escape. Read the object back afterwards before concluding that nothing changed.
  --block-writes     for learning what a write sends when its path is NOT known. Nothing is intercepted until --arm-after seconds have
                     passed (a timer: it does not check that the page has loaded) and the [ARMED] line is printed: change nothing in the page
                     before that line (the first line says so too), and load everything the form needs before it, because from then on the
                     POSTs that only read (list, search) fail as well. From then on the non-GET requests of the classes below are intercepted
                     BEFORE they leave the browser, recorded (needs --out) and failed; a form post, which navigates, is answered 204 so the
                     page stays as it is. GET / HEAD / OPTIONS pass.
                     Intercepted (measured in headless Chrome 154 over plain http on loopback; https, HTTP/2 and the headed Chrome-Debug
                     were not measured): XHR, fetch (also keepalive), sendBeacon, <a ping>, CSP violation reports and form posts of the page,
                     its same-site frames and its dedicated workers and — attached automatically — of its frames of other sites (sandboxed
                     ones too). While armed the page's own requests bypass service workers (Network.setBypassServiceWorker), so a page a
                     service worker controls is intercepted in the page. So do the requests of its dedicated workers, each told in its own session: the page's
                     bypass does not reach them (measured: a worker's POST went to the service worker, and what that forwards is not reliably stopped); a worker
                     whose session refuses it is named ([UNCOVERED]). The bypass is a setting of the tab (whoever else is connected to it
                     gets it too, and the page uses the network instead of its worker's cache while armed); it is switched off when the
                     window ends and is gone when the connection closes (measured).
                     NOT intercepted, and what the tool says about it:
                       - a request with a huge body: the message Chrome sends when it pauses a request carries the body twice (as base64 and
                         as text; every zero byte of a binary body is six characters of the text) and can take tens of seconds to arrive;
                         Chrome's DevTools server drops a message over 256 MiB (its own log says "Too large write data is pending"). Such a
                         request is never reported: Chrome holds it while the interception is on and lets it go when the interception ends,
                         so it reaches the platform after the window and is listed as escaped ([ESCAPED], exit 1). Measured against Chrome 154:
                         reported: text 104 MiB, random binary 100 MiB, zero-filled binary 32 MiB; held: text 112 MiB, random binary 150 MiB,
                         zero-filled binary 40 MiB — that is, from about 110 MiB of text or random binary, about 35 MiB of zero-filled binary.
                         (Node's built-in WebSocket would already drop the connection at a message of 128 MiB, 56 MiB of text, so a run that
                         intercepts uses a client of its own.) Do not upload huge files while armed.
                       - what a service worker sends itself (messages, push, background sync): not reliably — Chrome ignores the interception
                         for a worker that a page navigation started, and the tool cannot tell how this one was started.
                       - shared workers (and service workers) — also ones that started while armed and ended again before the window did, which
                         no target list shows: they are noticed as they start and named with their origin only and when they started and ended —,
                         windows this tab opened (also ones that closed again; a window that appears while armed with no opener
                         this tab knows — a noopener popup, another tab — is named as such), other tabs, and what a frame of another site
                         sends in its last moments when the page removes it: named in blockWrites.uncovered ([UNCOVERED]) — at arming when they
                         exist then, at the end for the rest — but what they send is neither stopped nor seen, so an empty escaped says
                         nothing about them. A worker is named when its origin is the tab's (now, or at any time since the run attached), one of
                         its frames', or of the same SITE (the host without port and scheme; its last two labels) as one of them: a frame of the
                         same site and another origin lives in the page's process and is no target of its own, so nothing says which origin it has;
                         the workers of other sites are not this tab's (Chrome's site isolation, on by default, keeps a frame of another site out of
                         the page's process; without it such a frame is not seen and its workers are not named).
                       - WebSocket messages, also from dedicated workers: counted per connection in blockWrites.websocketFrames, not stopped;
                         other channels than HTTP requests and WebSockets (WebTransport, WebRTC data channels) are not looked for.
                       - a request the page queued with fetchLater(): the browser sends it itself when its delay is over or the page goes away, and does
                         not pause it (measured, Chrome 154): it reaches the platform, and is listed as escaped ([ESCAPED], exit 1) when the run sees it go.
                       - a cross-origin request that needs a CORS preflight (a JSON content type, a custom header) reaches the interception only after its
                         preflight succeeded: Chrome sends the preflight (an OPTIONS, a read: it passes) BEFORE the interception sees the request, and then pauses the request like any other.
                         One whose preflight did not succeed is neither paused nor sent (measured, Chrome 154: a refused preflight, a closed port, a refused redirect — the server received the
                         preflight at most, never the request). The run says so — lists it in notSent ([NOT_SENT]) with the reason, not as an escape — ONLY when all four signals hold, each seen by
                         this run: (1) the network layer reported ONE request with the initiator "preflight" that names this request, in the request's own session (a dedicated worker's: in the
                         session of the frame that made the worker, where its requests are paused); (2) that preflight failed: Network.loadingFailed for it (and no 2xx answer), or an answer with a
                         status outside 2xx, or this run failed it; (3) the request itself ended in Network.loadingFailed, with no answer (responseReceived) and no sending
                         (requestWillBeSentExtraInfo) reported; (4) no Fetch.requestPaused ever carried its network id (nor, without one, its method and address). Anything else that was not
                         paused stays what it was — an escape ([ESCAPED], exit 1, complete false) when it was seen while armed; beforeArming or afterWindow (listed apart, exit 0) when it was seen before
                         arming or after the window: a CORS error of the preflight family alone, a request without a preflight of its own on record (one that used
                         a cached preflight, one whose preflight was reported in another session), a preflight answered 2xx (also one that does not allow a header of the request: the request's
                         CORS error is its only word), a preflight that never reported a failure (the page gave the request up while it waited), a redirected request. The four signals are judged
                         for a request seen before arming too: it is notSent when they show it, and otherwise stays in beforeArming, assumed to have gone out.
                         A request the page started BEFORE arming and the browser sent while armed (one that waited for a slow preflight: startedBeforeArming; the next hop of a redirect answered
                         after arming) is not paused either: it is listed as escaped.
                       - anything sent before arming (beforeArming) or after the window; and, when this command dies (SIGKILL, a crash) or the
                         connection to the tab drops, a request that is paused at that moment: Chrome lets it go.
                     blockWrites.complete is false whenever something of that list was found inside the window (items in uncovered, WebSocket
                     messages, escapes, requests that could not be failed, a lost connection, a run that was never armed or was interrupted;
                     the closing line says [NOT_COMPLETE]); what went out before arming or after the window is listed apart (beforeArming,
                     afterWindow) and does not change it. The exit code does not change for it: 0 does not mean that nothing left the browser. What the page and the frames it intercepts
                     sent after arming without being stopped is in blockWrites.escaped ([ESCAPED]). A page may resend a request that failed
                     by itself, after the window: reload it or close the form as soon as the recording is made.
                     Use the ONE tab that [TAB] names (a second intercepting dy capture on the same tab, by this user account, is refused). It cannot stop a write made with GET.
                     Ctrl-C, SIGTERM, SIGHUP or SIGQUIT answers the paused requests and saves what was recorded (interrupted: true; exit 130); a
                     second Ctrl-C exits at once, and Chrome lets a paused request go. The protection ends the moment the signal arrives: what the
                     page sends before the process exits is not stopped. With --url the tab this run opened is then closed before the process exits
                     (over the browser's own connection, before the page's is dropped: what is paused is let go when that connection closes), or the
                     notes say which tab is still open — a page that retries a failed save would complete it. Closing a tab runs its page's pagehide and unload handlers,
                     and what they sent went out after the interception was off (measured: every beacon and keepalive fetch of such a page, at the end of a
                     run and on every Ctrl-C): so with --url (--block alone too) the run first switches the scripts of the tab it opened off — no prompt for leaving
                     the page (beforeunload, after a click) can hold it, nothing can retry — leaves it for about:blank while the interception is still on, waits for a
                     quiet moment, and only then ends the interception and closes the tab: what the handlers send as the page goes is intercepted, recorded
                     (leaving: true in blockedRaw) and failed like anything else, and blockWrites.leftPage says how it went ([LEAVING]). Each frame of another site is
                     navigated away by its own session first (a frame that goes with the page releases what its handlers send, unseen — measured); one that cannot be
                     goes with the page and is named ([UNCOVERED] frame closed when the run left the page). A page that cannot be left within the limit is closed all the same: the run says
                     so, blockWrites.complete is false, and what its handlers send as it closes is not stopped. A request counts as intercepted only once the browser
                     confirmed the answer ([BLOCKED]); otherwise [RELEASED], listed in blockWrites.notFailed. Exit 1 when something
                     escaped, could not be failed, or the connection was lost (plain --block too; it comes before 77). WebSocket messages do
                     not change the exit code (a page with a heartbeat would make 1 the normal result): read blockWrites.websocketFrames.
                     The file: created 0600, written when the run ends (a placeholder says "running" from the start; a copy goes to the temp
                     directory if the path stopped working, and that run exits 1 whatever it found — as every command does whose --out was not
                     written; 77 stays 77); a warning is printed when --out lies inside a git working tree. It holds
                     the requests as Chrome hands them over at the Fetch stage — the headers the page set (Chrome adds a few later), the body
                     as handed over: a file part of a multipart body is not, and is marked postDataMissing / postDataPartsMissing;
                     postDataBytes is the number of bytes recorded — so keep it out of any repository. In blockedRaw the url and the
                     Referer lose the values of credential-named query parameters and the password of user:password@, and the values of
                     credential-named headers are dropped (the names stay). Credential names: split into words at anything that is not a
                     letter or digit and inside camelCase; a name matches when a word contains token, csrf, xsrf, cookie, secret, signature,
                     passport, password, passwd or sessionid, or is authorization, oauth, pwd, ticket, jwt, bearer or apikey, or two words
                     in a row are api key, session id, auth key or auth code, or it is a_bogus, verifyFp or fp; author_id and
                     needSingleVideoAuth are not credential names. Not covered: other names (sid, s_v_web_id, X-Sign …), a value nested in
                     another URL, the whole body; the urls in raw with --with-values are whole. Read the object back afterwards.
  --arm-after <s>    with --block-writes: seconds to wait before arming, so the page can load and render (default 10; must be less than
                     --seconds; at most ${MAX_SECONDS})
  --script <file>    drive the tab this run opened (--url is required) with a script of clicks, so that a capture learns what a page's button sends WITHOUT the write reaching the platform.
                     The file is JSON of at most 256 KB (the steps: src/page-driver.mjs; node tools/driver-check.mjs <file> checks one offline); it is read and checked, whole, before anything is opened:
                     a script that is not valid is a usage error (exit 2) that names the step, and nothing is opened.
                     EVERY script needs --block-writes and --out and may not go with --keep-tab, whatever its steps — also a script that only looks (survey, waitFor, waitIdle, count, exists, wait): the driver answers
                     every native dialog the page opens by itself (a confirm before a save, an auto-save, a session renewal; the policies stop, the default, and fail answer no and end the run, dismiss answers no and goes on, accept answers OK and goes on)
                     and the page then goes on with its own code — a write, perhaps, on its No branch, or after an alert — which only the interception holds back (measured with nothing intercepting: a page that asked by itself and wrote on its No branch wrote under stop, under fail, after an alert and after a prompt, 4 of 4).
                     A script without --block-writes, without --out or with --keep-tab is refused before anything is opened (exit 2).
                     Its total time limit (totalTimeoutMs in the script, else the driver's 120 s) plus 2 s for the requests the page sends late must fit in the window after arming (--seconds less --arm-after).
                     The driver acts only in the background tab this run opened, never navigates and never closes a tab (the run closes its own at the end, as always).
                     The script starts only after the [ARMED] line and only if the interception is armed and confirmed, the tab is not on a login page and nothing is [UNCOVERED] but open WebSockets (their messages are no requests: blockWrites.websocketFrames; a message the page sends over one because of a click is
                     counted there, not held back, and does not change the exit code). These conditions are checked once, when the interception is armed: what appears while the script runs (a shared worker, another tab, a window the page's own script opens) is named at the end ([UNCOVERED], [NOT_COMPLETE])
                     and does not stop it, and a tab that goes to a login page later is not noticed (of the navigations the driver stops only for one that leaves the page's origin or reaches a logout address). A logout the page called before the interception was armed ([LOGOUT_CALLED], exit 77 at the end) is not seen by that start condition:
                     it does not keep the script from running. Otherwise the run says [SCRIPT_NOT_RUN] and why, and ends as a capture without a script (the exit code is not changed for it: read driver.ran); --script-despite-uncovered runs the script although items are uncovered
                     (what they send reaches the platform whatever it does; it is also the way to run one while another tab of the site is open).
                     From the moment the script starts to the end of the interception a request of any method whose path contains "logout", and a navigation to a page of LOGOUT_PAGES of this run's site (the path as the browser spells it: an escaped, differently cased or double-slashed spelling is not recognised), is failed (a navigation: answered 204, the page stays):
                     the driver refuses a link, a form or a control that says so but cannot stop a button whose own script goes there, and a GET passes --block-writes. That covers the request types --block-writes intercepts (XHR, fetch, ping, other, navigations), not what is loaded as any other type from such an address
                     (an image, a script, a stylesheet, a font, a media file, an EventSource, a prefetch): that arrives, and the run does not report it.
                     Each step is a [DRIVER] line (never page text); the result gets a top-level "driver" (ok, stopReason, stoppedAt, notRun, error, steps { i, do, ok, ms, detail }, page, requests, dialogs, cleanup: the driver's own fields and nothing else of the page;
                     { ran: false, reason } when the script did not run); a driver that did not succeed makes the exit code 1 (the recording is still written).
                     On every way out — the normal end, an error, Ctrl-C (exit 130) — the driver is told to stop BEFORE the interception is taken off, and is waited for, so that it never outlives the interception (a press that went down comes up, nothing is sent after the stop;
                     a driver that does not stop in time is named in blockWrites.notCovered).
                     On Ctrl-C the hook of a script run keeps a clock to the 4 s that bin/dy.mjs gives all the hooks together: the driver is waited for, the page left and the interception ended only as far as it allows, and the close of the
                     tab is SENT by about 2.7 s whatever else took long (a page whose renderer is busy answers nothing, and the process exits when the 4 s are over). A page that did not leave — the navigation was started, but the browser still lists
                     the tab at its page — is closed FIRST, with the interception still on, and [LEAVING] says that it could not be left: a script run says "left" only when the browser lists the tab at about:blank or no longer lists it.
                     Sent is not done, and closing is not stopping: a page whose renderer is busy (a click handler that has not returned) outlives Target.closeTarget by the browser's unload timeout, about half a second, with nothing intercepting it, and what it sends in that
                     time — its handler's save, the beacons and keepalive fetches of its pagehide and unload handlers — is neither stopped nor seen (measured, headless Chrome 154: handlers let go 0.1 to 0.45 s after the close sent them, one let go 0.7 s after sent nothing, one that returned before the close was held);
                     the tab, which had been told to leave for about:blank, then stays open there although the close was confirmed. A busy old document can outlive "left" the same way (a navigation that commits while it is still busy). With the scripts of the page switched off
                     (leftPage.scriptsOff) a closing tab runs no pagehide or unload handler; where that failed they run as it closes, and what they send is not stopped either.
                     What the driver cannot do: stop a page's own script that navigates, opens a window or starts a download (the run stops when it sees one, after the fact; a logout is the one thing the interception answers), drive an iframe, a closed shadow root or a native <select>. A window the page's own script
                     opens stays open when the run ends (it is named as uncovered: close it yourself); a write made with GET is neither failed nor named. Nothing here was run on a real site or on the headed Chrome-Debug: the limits above were measured in headless Chrome 154 on pages of a local server.
                     This is NOT a guarantee that nothing was written: everything said above about --block-writes holds for a script too — read the object back afterwards.
  --script-despite-uncovered  with --script and --block-writes: run the script although items are [UNCOVERED] (see --script)
  --out <file>      write the JSON result to a file

Default output groups requests by method + host + path and keeps names only.
Blocking only covers the tab this command is attached to (with --block-writes also its frames of other sites and its dedicated workers),
only requests matching --block (with --block-writes: the requests above), and only while the command runs.
capture sends no request of its own and does not check who the session is: --expect-* and DY_EXPECT_* do
not apply to it (the page it records makes its requests as whichever login the tab has).
`;

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Is this URL one of the --block patterns? Exported for tests. */
export function blockedBy(url, patterns) {
    return patterns.find((p) => url.includes(p)) ?? null;
}

/** With --block active, a non-GET request that no pattern matched: it left the browser. Exported for tests. */
export function unblockedWrite(request, patterns) {
    return patterns.length > 0 && !READ_METHODS.has(request?.method) && !blockedBy(request?.url ?? '', patterns);
}

/**
 * Request types a write can be sent as: XHR (in Chrome 154 also fetch(): the Fetch domain reports its type as XHR, the network layer
 * as Fetch), beacons and <a ping> (Ping), the rest (Other), form posts (Document — every navigation is paused, GETs go on) and CSP violation
 * reports (CSPViolationReport in the Fetch domain, although the network layer calls them Other; measured: a pattern for Other does not pause
 * them, this one does, and failing them keeps them from the server).
 */
const WRITE_TYPES = Object.freeze(['XHR', 'Fetch', 'Ping', 'Other', 'Document', 'CSPViolationReport']);
const escapeGlob = (s) => s.replace(/[\\*?]/g, (c) => `\\${c}`);

/** The Fetch.enable patterns: the --block URL texts always, and — once --block-writes is armed — every write type. Exported for tests. */
export function fetchPatterns({ blocks = [], armed = false } = {}) {
    const patterns = blocks.map((b) => ({ urlPattern: `*${escapeGlob(b)}*`, requestStage: 'Request' }));
    if (armed) for (const resourceType of WRITE_TYPES) patterns.push({ urlPattern: '*', resourceType, requestStage: 'Request' });
    return patterns;
}

/**
 * What to do with a request the browser paused: fail it (it matched a --block text, it is a write after arming, or — while a --script runs — it is a request that would end the
 * session: `logoutGuard`, see logoutRequest) or let it go on (a read). A paused request must always be answered one way or the other, or the page hangs. Exported for tests.
 * A --block text fails whatever the method, an OPTIONS too — also the CORS preflight of a request that matches: it is a request of its own, to the same address, and failing it is what keeps the
 * request behind it from ever being sent (the run then says that it was this run that failed its preflight: notSent, see notSentReason). The first fix of this branch let such a preflight go
 * on, so that the request behind it would be paused and recorded; the two reviews of 2026-10-09 measured that the request is then held only as far as the pause holds — a window that ends, a
 * connection that drops, a huge body — and it reached the target. Nothing exempts a preflight from a text.
 */
export function pauseAction({ method, url, type, blocks = [], writesArmed = false, logoutGuard = false, siteId = null }) {
    const pattern = blockedBy(url ?? '', blocks);
    if (pattern) return { action: 'fail', reason: 'pattern', pattern };
    if (writesArmed && !READ_METHODS.has(method)) return { action: 'fail', reason: 'write', pattern: null };
    // (the driver cannot stop a button whose own script sends the tab to a logout address, and --block-writes lets a GET through: this is where that is stopped)
    if (logoutGuard && logoutRequest(url ?? '', siteId, type)) return { action: 'fail', reason: 'logout', pattern: null };
    return { action: 'continue', reason: 'read', pattern: null };
}

/**
 * The non-GET requests the tab sent (seen by the network layer) that were never paused by the interception layer — they left the
 * browser, unless the browser itself refused them before they left (`notSent`, see notSentReason). `seen`: [{ requestId, method, url, phase, pattern, notSent, sentPhase }]
 * (`phase`: before | arming | armed | after — when the network layer reported the request; an `armed` boolean is read as armed / before; `sentPhase`: when the network stack
 * last reported SENDING it — later than `phase` for a request that waited for its CORS preflight), `interceptedIds`: the ids of the paused ones. Split by when they were sent:
 * before arming or while it was happening (expected: the page's own tracking), after the window was closed, or during it (an escape — also one the page started before arming
 * and the browser sent while armed). Exported for tests.
 */
export function reconcileWrites(seen, interceptedIds) {
    const left = seen.filter((w) => !interceptedIds.has(w.requestId));
    const phaseOf = (w) => w.phase ?? (w.armed ? 'armed' : 'before');
    const early = (w) => ['before', 'arming'].includes(phaseOf(w));
    const went = left.filter((w) => !w.notSent);
    // (a request the page started before arming went out when the browser sent it: while armed — an escape —, or after the window)
    const sentLater = (w, phase) => early(w) && w.sentPhase === phase;
    return {
        beforeArming: went.filter((w) => early(w) && !w.pattern && !sentLater(w, 'armed') && !sentLater(w, 'after')),
        afterWindow: went.filter((w) => phaseOf(w) === 'after' || (sentLater(w, 'after') && !w.pattern)),
        escaped: went.filter((w) => phaseOf(w) === 'armed' || (w.pattern && phaseOf(w) !== 'after') || sentLater(w, 'armed')),
        notSent: left.filter((w) => w.notSent),
    };
}

/**
 * Was a request that the network layer reported, and the interception never paused, refused by the browser before it left? Chrome sends a cross-origin request that needs a CORS preflight
 * only after the preflight succeeded, and runs the preflight BEFORE the interception sees the request (measured, Chrome 154) — so a request whose preflight did not succeed is neither
 * paused nor sent. The run says so (the reason, a text) ONLY when all FOUR signals hold, each seen by the run; with fewer, null: the request stays what it was (escaped, beforeArming,
 * afterWindow) — a real escape is never relabelled, and in doubt it is an escape.
 *   1. `preflights`: the reports of the network layer of a request with initiator "preflight" that names this request, in its session (a dedicated worker's: in the session of the frame that
 *      made it) — one per requestWillBeSent, so a preflight that was redirected counts twice. Exactly ONE; and the request is not a redirected one either (`hops` 1: an earlier hop was sent, and
 *      the preflight on record is not known to be this hop's). Each: { status: the HTTP status of its answer or null, failure: what Network.loadingFailed said of it or null, stopped: this run failed
 *      it and the browser confirmed }.
 *   2. that preflight failed: it ended in Network.loadingFailed without a 2xx answer, or it was answered with a status outside 2xx, or this run failed it. A preflight answered 2xx — also one that
 *      does not allow a header of the request —, one that reported nothing (the page gave the request up while it waited) and one answered 2xx that failed afterwards are NOT such a preflight.
 *   3. `failed`: the request itself ended in Network.loadingFailed ({ errorText, corsError }), with no answer (`responded`) and no sending (`sent`: requestWillBeSentExtraInfo) reported.
 *   4. `paused`: no Fetch.requestPaused ever carried its network id (nor, without one, its method and address): a paused request is the interception's.
 * A CORS error of the preflight family on the request is consistent with all this and proves nothing by itself: it is only quoted. Exported for tests.
 */
export function notSentReason({ preflights = [], failed = null, responded = false, sent = false, paused = false, hops = 1 } = {}) {
    if (hops !== 1) return null;
    if (preflights.length !== 1) return null;
    const pf = preflights[0];
    const ok = Number.isInteger(pf.status) && pf.status >= 200 && pf.status < 300;
    const refused = Number.isInteger(pf.status) && !ok;
    const failedItself = pf.failure !== null && pf.failure !== undefined && !ok;
    const byThisRun = pf.stopped === true && !ok;
    if (!refused && !failedItself && !byThisRun) return null;
    if (!failed || responded || sent) return null;
    if (paused) return null;
    if (refused) {
        return typeof failed.corsError === 'string' && failed.corsError.includes('Preflight')
            ? `its CORS preflight was refused (${failed.corsError})`
            : `its CORS preflight was answered ${pf.status} (${failed.errorText ?? 'failed'})`;
    }
    // (a preflight this run failed — a --block text matched its address, or the logout guard of a script did — is said to be the run's doing: that is how it failed, and what the operator must be told;
    // the network layer's words for it are quoted when it reported the failure, and a failure it did not report says what the run did)
    if (byThisRun) return `its CORS preflight was failed by this run (${pf.failure ? (pf.failure.errorText ?? 'failed') : 'net::ERR_BLOCKED_BY_CLIENT'})`;
    // (the preflight's own failure, in Chrome's words)
    return `its CORS preflight failed (${pf.failure.errorText ?? 'failed'})`;
}

/** What Network.loadingFailed said, as one short text: Chrome's error, and its CORS error when it gave one. Exported for tests. */
export function failureText(failed) {
    if (!failed) return null;
    return `${failed.errorText ?? 'failed'}${failed.corsError ? ` (${failed.corsError})` : ''}`;
}

// Credential values (headers, URL query values) are dropped before anything is kept; see src/redact.mjs. The body is kept as Chrome handed it over.
export { withoutCredentials };

/**
 * The body of an intercepted request, as Chrome hands it over. Chrome's `postData` string is lossy for a binary body (a 256-byte body arrived as 128
 * characters); `postDataEntries` has the bytes. Text when the bytes are UTF-8, otherwise base64 (`postDataBase64`, with `postData: null`).
 * An entry without `bytes` is a part Chrome did not hand over (a file chosen with <input type=file> inside a multipart body, a stream): what is
 * recorded is then NOT the whole body — it is marked (`postDataMissing`, and `postDataPartsMissing` counts the parts), and `postDataBytes` is the length
 * of what was recorded, not of the body. Exported for tests.
 */
export function bodyOf(rq) {
    const all = Array.isArray(rq?.postDataEntries) ? rq.postDataEntries : [];
    const entries = all.filter((e) => typeof e?.bytes === 'string');
    const parts = all.length - entries.length;
    const marker = parts > 0 || (rq?.hasPostData && entries.length === 0 && rq?.postData == null)
        ? { postDataMissing: true, ...(parts > 0 ? { postDataPartsMissing: parts } : {}) } : {};
    if (entries.length > 0) {
        const bytes = Buffer.concat(entries.map((e) => Buffer.from(e.bytes, 'base64')));
        try {
            return { postData: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), postDataBytes: bytes.length, ...marker };
        } catch {
            return { postData: null, postDataBase64: bytes.toString('base64'), postDataBytes: bytes.length, ...marker };
        }
    }
    return { postData: rq?.postData ?? null, ...marker };
}

// What the first key of a file that holds values says (records F6): the terminal and the help warn, and the file — which travels — did not.
const SENSITIVE = 'this file holds request bodies, headers and URLs as Chrome handed them over (credential values are dropped from headers and query strings, nothing else is: tokens in a body, account ids, business values) — keep it out of any repository, and do not share or publish it';

/** The worker-like targets Target.setDiscoverTargets reports, and what they are called in the result. */
const WORKER_KINDS = Object.freeze({ shared_worker: 'shared worker', service_worker: 'service worker', worker: 'dedicated worker' });
const nowIso = () => new Date().toISOString();

const SERVICE_WORKER_REASON = 'what it sends itself (messages, push, background sync) is not reliably stopped: Chrome ignores the interception for a worker that a page navigation started (measured) and the tool cannot tell how this one was started; the page\'s own requests bypass it while armed';

/**
 * The site of an origin, from above: its host without the port and the scheme — the whole host for an IP address or a name of one label (localhost), otherwise its last two labels.
 * Chrome keeps the documents of one site in one process, so a frame of another origin of the same site lives in the page's process and is no target of its own: nothing the run is told says
 * which origin it has, and a worker is held to belong to this tab when it is of the same SITE as an origin this tab is known to use (see relatedTo). The registrable domain needs the public
 * suffix list, which this project does not carry (it has no dependencies): two labels over-match (a.co.uk and b.co.uk are one site here), they never under-match. null: not an address.
 * Exported for tests.
 */
export function siteOf(origin) {
    let host;
    try { host = new URL(origin).hostname.replace(/\.+$/, ''); } catch { return null; } // (the URL parser has written the host in lower case)
    if (!host) return null;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return host; // (an IPv6 address has no dot once the URL parser has written it: one label, the whole host, like localhost)
    return host.split('.').slice(-2).join('.');
}

/** Is `origin` of the same site as one of `origins`? Exported for tests. */
export function relatedTo(origin, origins) {
    const site = siteOf(origin);
    return site !== null && origins.some((o) => siteOf(o) === site);
}

const RELATED_WHY = 'its origin is not the page\'s but the same site as the page, one of its frames or a page this tab went to (a frame of that site and another origin lives in the page\'s process and is no target, so nothing tells this worker from one of another tab)';

/**
 * Targets of the debugged Chrome that belong to this tab or its site and whose requests this run's interception does not stop: frames in
 * another process that could not be attached, shared workers of the site, of the origin of a frame of this tab or of the same site as one of the origins this tab uses, service workers (whether attached
 * or not: what they send themselves is not reliably stopped), windows the tab opened (`openerId` is the tab), other tabs of the site.
 * `Target.getTargets` answers on the page's own connection. Each item says why. `frameOrigins`: the origins of the frames of other sites this tab holds. `related`: the origins this tab has been at since the
 * run began (the page it navigated to is another): a worker of one of these, or of any origin of the same site as one of these, the site or a frame, is named — whose frame it came from is not told.
 * `frameIds`: the target ids of the frames the run knows to be this tab's (it attached to them, or they are children of the tab or of such a frame): an iframe target of the list that is one of them, or a child of one, is
 * this tab's although its parent frame is no target (a frame of another site nested in a frame of the page's own site).
 * Exported for tests.
 */
export function uncoveredTargets(targetInfos, { tabId, origin, covered = new Set(), frameOrigins = [], related = [], frameIds = new Set() } = {}) {
    const out = [];
    const known = [origin, ...frameOrigins, ...related];
    for (const ti of targetInfos ?? []) {
        if (!ti || ti.targetId === tabId) continue;
        let tiOrigin = null;
        try { tiOrigin = new URL(ti.url).origin; } catch { /* not a URL */ }
        const sameOrigin = tiOrigin !== null && tiOrigin === origin;
        const ofAFrame = tiOrigin !== null && frameOrigins.includes(tiOrigin);
        const ofARelated = tiOrigin !== null && !sameOrigin && !ofAFrame && relatedTo(tiOrigin, known);
        const item = (kind, reason) => ({ kind, reason, targetId: ti.targetId, url: pathOnly(ti.url ?? '') });
        if (ti.type === 'service_worker' && (sameOrigin || ofAFrame || ofARelated)) {
            out.push(item(sameOrigin ? 'service worker of the site' : ofAFrame ? 'service worker of a frame of this tab' : 'service worker of a related origin', ofARelated ? `${RELATED_WHY}; ${SERVICE_WORKER_REASON}` : SERVICE_WORKER_REASON));
            continue;
        }
        if (covered.has(ti.targetId)) continue;
        if (ti.type === 'iframe' && tabId && (ti.parentFrameId === tabId || frameIds.has(ti.targetId) || frameIds.has(ti.parentFrameId))) out.push(item('out-of-process iframe', 'a frame in another process: its requests are not seen by this connection'));
        else if (ti.type === 'shared_worker' && sameOrigin) out.push(item('shared worker of the site', 'Fetch interception does not stop a shared worker\'s requests (measured), and its network events are not reported here'));
        else if (ti.type === 'shared_worker' && ofAFrame) out.push(item('shared worker of a frame of this tab', `its origin is the one of a frame of another site this tab holds; Fetch interception does not stop a shared worker's requests (measured), and its network events are not reported here`));
        else if (ti.type === 'shared_worker' && ofARelated) out.push(item('shared worker of a related origin', `${RELATED_WHY}; Fetch interception does not stop a shared worker's requests (measured), and its network events are not reported here`));
        else if (ti.type === 'page' && tabId && ti.openerId === tabId) out.push(item('window opened by this tab', 'a separate tab: its requests are not seen by this connection'));
        else if (ti.type === 'page' && sameOrigin) out.push(item('other tab of the site', 'a separate tab: its requests are not seen by this connection'));
    }
    return out;
}

const MAX_BODY = 200_000;

/** Field names of a request body, without values. Exported for tests. */
export function bodyKeys(text) {
    if (text === null || text === undefined || text === '') return null;
    try {
        const v = JSON.parse(text);
        if (v && typeof v === 'object' && !Array.isArray(v)) return { kind: 'json', keys: Object.keys(v).sort() };
        return { kind: 'json', keys: [] };
    } catch { /* not JSON */ }
    // (one name=value followed by anything but whitespace: `&name=value` pairs are part of that; a group for them would make a body with whitespace after many pairs take exponential time)
    if (/^[^\s=&]+=\S*$/.test(text)) {
        return { kind: 'form', keys: [...new Set(new URLSearchParams(text).keys())].sort() };
    }
    return { kind: 'text', bytes: text.length };
}

/** host + path of every captured request to a logout endpoint. Exported for tests. */
export function logoutCallsIn(requests) {
    const out = new Set();
    for (const r of requests) {
        let u;
        try { u = new URL(r.url); } catch { continue; }
        if (/\/logout(\/|$)/i.test(u.pathname)) out.add(u.host + u.pathname);
    }
    return [...out].sort();
}

/** Group captured requests by method + host + path, names only. Exported for tests. */
export function groupCaptured(requests) {
    const groups = new Map();
    for (const r of requests) {
        let u;
        try { u = new URL(r.url); } catch { continue; }
        const key = `${r.method} ${u.host}${u.pathname}`;
        let g = groups.get(key);
        if (!g) {
            g = { method: r.method, host: u.host, path: u.pathname, type: r.type, count: 0, statuses: new Set(), queryKeys: new Set(), bodyKinds: new Set(), bodyKeys: new Set(), headerNames: new Set() };
            groups.set(key, g);
        }
        g.count += 1;
        if (r.status !== undefined) g.statuses.add(r.status);
        for (const k of u.searchParams.keys()) g.queryKeys.add(k);
        for (const h of Object.keys(r.headers ?? {})) g.headerNames.add(h);
        const b = bodyKeys(r.postData);
        if (b) {
            g.bodyKinds.add(b.kind);
            for (const k of b.keys ?? []) g.bodyKeys.add(k);
        }
    }
    const sorted = (s) => [...s].sort();
    return [...groups.values()].map((g) => ({
        method: g.method, host: g.host, path: g.path, type: g.type, count: g.count,
        statuses: sorted(g.statuses), queryKeys: sorted(g.queryKeys), bodyKinds: sorted(g.bodyKinds),
        bodyKeys: sorted(g.bodyKeys), headerNames: sorted(g.headerNames),
    }));
}

export async function run(opts, ctx) {
    const site = getSite(requireOption(opts, 'site'));
    const seconds = positiveInt(opts, 'seconds', 30);
    if (seconds > MAX_SECONDS) throw usageError(`--seconds ${seconds} is more than ${MAX_SECONDS} (one day)`, 'A longer timer overflows and would end the window after a millisecond.');
    const withValues = Boolean(opts['with-values']);
    if (withValues && !opts.out) throw usageError('--with-values keeps values only in a file: add --out <file>');
    const blocks = opts.block ?? [];
    if (blocks.some((b) => !b.trim())) throw usageError('--block needs a non-empty text');
    if (blocks.length > 0 && !opts.out) throw usageError('--block records the intercepted requests: add --out <file>');
    const blockWrites = Boolean(opts['block-writes']);
    if (blockWrites && !opts.out) throw usageError('--block-writes records the intercepted requests: add --out <file>');
    // (F3 of the safety review: Page.reload of a tab that shows the result of a form POST sends that POST again, with no question; with --block-writes nothing is intercepted when the
    // tab reloads — it is the way to learn a write WITHOUT sending it, and the reload would have sent one. Measured: the reviews' case reached the server 8 ms into the run.)
    if (blockWrites && opts.reload) {
        throw usageError('--reload cannot go with --block-writes: Page.reload re-sends a form POST that the tab shows the result of, without asking, and nothing is intercepted until [ARMED]',
            'Reload the page yourself before the run, or let --url open a fresh tab (it starts with a GET); for a path you know, --block <text> with --reload stops that path while the page reloads.');
    }
    if (opts['arm-after'] !== undefined && !blockWrites) throw usageError('--arm-after goes with --block-writes');
    const armAfter = positiveInt(opts, 'arm-after', 10);
    if (armAfter > MAX_SECONDS) throw usageError(`--arm-after ${armAfter} is more than ${MAX_SECONDS} (one day)`, 'A longer timer overflows and would arm after a millisecond.');
    if (blockWrites && armAfter >= seconds) throw usageError(`--arm-after (${armAfter}) must be less than --seconds (${seconds}): the window after arming is where the write is made`);
    // `--script`: the file, the script and what it needs are settled HERE, before the output file is probed and before anything of the browser is touched (I1–I3). The page driver is the real
    // one unless a test hands a stand-in over it; a run without --script never looks at it.
    const driver = opts.script === undefined ? null : { ...pageDriver, ...(ctx.pageDriver ?? {}) };
    const prepared = prepareScript(opts, { driver, seconds, armAfter, blockWrites });
    const intercepting = blocks.length > 0 || blockWrites;
    // What holds values (bodies, full URLs, answers): those files are written by this command itself (0600, a copy elsewhere when the path stops working), never printed.
    const recordsValues = intercepting || withValues;
    const sleepFn = ctx.sleep ?? sleep;
    // The file is checked before the browser is touched: what cannot be written would lose the write the operator is about to make.
    let outProbe = { problem: null, created: false };
    if (opts.out) {
        outProbe = probeOut(opts.out);
        if (outProbe.problem) throw usageError(`--out ${opts.out}: ${outProbe.problem}`, 'The result is written when the command ends; a file that cannot be written would lose what was recorded, so this is checked first.');
        const tree = recordsValues ? insideGitTree(opts.out) : null;
        if (tree) ctx.note(`[WARN] --out lies inside the git working tree ${tree}: the file holds the requests as Chrome hands them over (tokens, ids, business values) — move it out, or keep it out of any repository`);
    }
    const removeEmptyOut = () => { if (outProbe.created) { outProbe.created = false; try { fs.unlinkSync(opts.out); } catch { /* gone */ } } };
    // `ctx.makeTransport` is the tests' stand-in for the page (as in makeTransport, transports.mjs).
    let t;
    try {
        t = typeof ctx.makeTransport === 'function' ? ctx.makeTransport(site, opts) : new PageTransport({ site, ...transportOptions(opts, ctx), bigMessages: intercepting });
    } catch (err) { removeEmptyOut(); throw err; }
    const reqs = new Map(); // "<session>|<network request id>" -> the XHR / fetch requests the tab (and its attached children) sent
    const blocked = []; // every request the interception layer paused and did not let go on; `answered` says whether the answer that fails it was confirmed
    const seenWrites = new Map(); // "<session>|<network request id>#<hop>" -> a non-GET request the network layer saw (a redirect is another hop of the same id)
    const interceptedIds = new Set(); // the same keys, of the paused requests this command answered
    const stoppedKeys = new Set(); // "<session>|<network request id>" of the requests whose failing (or 204) the browser confirmed: they did not reach the platform
    const netHops = new Map(); // "<session>|<network request id>" -> how many events (hops) of it the network layer has reported
    // What the network layer said about a request after it reported it (measured, Chrome 154; only while intercepting): the network stack reports what it SENDS
    // (Network.requestWillBeSentExtraInfo), the answer (responseReceived) or the failure (loadingFailed: Chrome's error, and the CORS error when it is one). A cross-origin request that
    // needs a CORS preflight is sent only after its preflight — a request of its own, whose initiator names the request — succeeded, and the preflight comes BEFORE the interception:
    // one whose preflight did not succeed is reported, never paused, never sent (see notSentReason). The same keys as netHops; the preflights by the id of the request they are for
    // (a dedicated worker's preflight is reported in its frame's session). The outcomes are judged at the end of the run, from what the network layer said by then — not as it stood when the request failed.
    // (what the network stack says it SENDS — requestWillBeSentExtraInfo — is kept by the request's id alone, not by session: a dedicated worker's request is reported in the worker's own session, but
    // its ExtraInfo comes in the session of the frame that made the worker, under the worker's request id — measured, Chrome 154. Looked up by the worker's key it was never found: the cross-check of
    // signal 3 was blind for a worker's request, and a worker's request that the page started before arming and the browser sent while armed was called beforeArming. Chrome's request ids were
    // measured as `<process id>.<counter>` (a worker's two requests: 59746.6, 59746.7), so an id seen in two sessions is taken for one request; were an id ever reused for two, keeping the
    // sending by the id alone can only make a request look SENT — the safe direction.)
    const sentAt = new Map(); // network request id -> the phase in which the network stack last reported sending it
    const answers = new Map(); // key -> the HTTP status of the answer to it
    const responded = new Set(); // keys of the requests for which the network layer reported an answer, whatever its status
    const failures = new Map(); // key -> { errorText, corsError } (Network.loadingFailed)
    const preflightsFor = new Map(); // network request id of a request -> [{ key, sid }]: the requests the network layer reported with initiator "preflight" that name it, and where (see notSentReason)
    const pausedIds = new Set(); // the network ids that a Fetch.requestPaused carried, whatever was done with the request
    const pausedAnon = new Set(); // "<method> <url without fragment>" of the paused requests that carried no network id (see writeKey)
    const writeKey = (method, url) => `${method} ${String(url ?? '').split('#')[0]}`; // (the address a request is reported with and the one it is paused with may differ in the fragment)
    const workerHops = new Map(); // network request id of a dedicated worker's request -> how many hops of it its own session has reported (it is paused in its frame's session under that id)
    const interceptedRaw = new Set(); // "<network request id>#<hop>" of the paused requests this command answered: a dedicated worker's request is recognised by its id alone
    const pending = new Set(); // answers sent to the browser and not yet confirmed
    const sockets = new Map(); // "<session>|<request id>" -> { url } of the WebSocket connections that are open
    const socketFrames = new Map(); // "<session>|<request id>" -> { url, frames, bytes } sent after arming (a message is not a request: nothing can stop it here)
    const swBlocked = new Map(); // "<method> <url>" -> how many writes were intercepted in a service worker's session (see buildResult)
    const openedWindows = new Map(); // targetId -> { url, closed } of the windows this tab opened while the command ran (Target.setDiscoverTargets)
    const goneFrames = []; // frames of other sites that went away while armed: what they sent in their last moments may be lost
    // Workers that appeared while armed (Target.setDiscoverTargets reports them as they are created and destroyed, browser-wide): Target.getTargets, asked at arming and at the end, cannot
    // name one that lives only inside the window — a SharedWorker started by an iframe that is then removed, or by a page that then navigates on. (F1 of the safety review.)
    const workersSeen = new Map(); // targetId -> { type, url, createdAt, destroyedAt } of the shared / service / dedicated workers that appeared after arming began
    const namedWorkers = new Map(); // targetId -> the item of `uncovered` that names it (its destroyedAt is filled in when the worker goes)
    const attachedIds = new Set(); // every target this run attached to (a dedicated worker it attached to is covered by the session it made)
    const frameOriginsSeen = new Set(); // every origin a frame of another site that belongs to this tab (itself, or nested in one) was seen at: the origin of the workers it starts
    const ourFrames = new Set(); // target ids of those frames
    const iframeUrls = new Map(); // targetId -> the latest address discovery gave an iframe target (browser-wide, so it is not yet known whose it is: that is known when this run attaches to it, or from its parent chain)
    // `armed` is what the pause decision uses. It is switched on BEFORE the round trip that arms Fetch, so a write Chrome pauses right
    // after enabling (its event can be read in the same chunk as the answer, before the code that awaited the answer runs) is already
    // failed. `phase` says how a request the network layer reports NOW is called: before / arming / armed / after. `ending`: the window is over,
    // nothing new is paused (also not in a child that attaches meanwhile).
    // `leaving`: the tab this run opened is being left, or has been, for about:blank under the interception (see leavePage; it stays on to the end of the run): what is paused or removed from then on is marked so.
    // `logoutGuard`: a --script is running (or has run): a request that would end the session is failed from here to the end of the interception (see pauseAction).
    const state = { armed: false, armedConfirmed: false, phase: 'before', closing: false, ending: false, leaving: false, bypassedAtArming: false, logoutGuard: false };
    let lostAt = null; // when the connection to the tab closed while the command was still running
    let teardownRun = null; // the one end of the interception: the normal end and Ctrl-C both wait for the same completion
    let liveConn = null;
    let autoAttach = null; // with --block-writes: { on: true } or { on: false, error }
    let discover = null; // with --block-writes: { on: true } or { on: false, error } (Target.setDiscoverTargets)
    let lastPausedAt = 0; // when the interception layer last reported a paused request (the end of the window waits for a quiet moment: see endInterception)
    let lastWriteAt = 0; // when the network layer last reported a non-GET request (leaving the page waits for a quiet moment too: a request the browser sends itself is not paused, only seen)
    let leaving = null; // the one leave of the tab a --url run opened: the normal end, Ctrl-C and a failure all wait for the same one (see leavePage)
    let leftPage = null; // what it found
    const leftFrameIds = new Set(); // target ids of the frames of other sites that leavePage navigated away itself, with their own interception on: their going is no loss
    let uncovered = [];
    let recordingStarted = false; // the placeholder is written: from here on the file is this run's
    let lock = null;
    // ---- `--script`: the page driver, which acts in the tab this run opened. The driver is told to stop (its signal) BEFORE anything of the interception is taken off, on every way out, and is waited for.
    // `driverState`: the script before it starts (waiting), refused (skipped), under way (running) or over (done: the driver's own account, or one made of its failure).
    const driverAbort = prepared ? new AbortController() : null;
    const driverStopMs = ctx.driverStopMs ?? 1500; // (the interrupt hook has 4 s in all, bin/dy.mjs)
    let driverState = prepared ? { phase: 'waiting' } : null;
    let driverRun = null; // the driver's run, once started: it never rejects (a driver that throws is a failed script)
    let driverStop = null; // the one stop: the normal end, an error, Ctrl-C and the finally all ask, the first wait is the only wait
    let driverNotStopped = false; // the driver was still running when the wait for it ran out
    let tabHref = null; // where the tab is now, as far as discovery told (--block-writes): a tab that went to a login page since it was opened is not a tab to click in
    const siteOrigin = t.origin ?? site.origin; // (a stand-in page says its own origin)
    // Every origin the tab itself has been at since the run began — the site's own origin to begin with: a page it navigates to starts workers of its own origin, which is not the one it started
    // with (R1 of the second review).
    const tabOrigins = new Set([siteOrigin]);
    const noteTabUrl = (u) => { try { tabOrigins.add(new URL(u).origin); } catch { /* no address yet, or not a URL */ } }; // (about:blank and an error page give the origin 'null': it belongs to no site, so it matches nothing)
    const quiet = (m) => { try { ctx.note(m); } catch { /* the terminal is gone */ } };
    const drainMs = ctx.drainMs ?? 3000;
    /** Wait for the answers sent so far to be confirmed — at most drainMs. */
    const settle = () => Promise.race([Promise.allSettled([...pending]), new Promise((resolve) => setTimeout(resolve, drainMs).unref())]);

    // ---- sessions: the tab itself, and — with --block-writes — the child targets Chrome attaches to it (frames of other sites, service workers, dedicated workers)
    // Each gets the same interception: same patterns for the phase, same pause decision, same recording, same fail / 204, same end of the window.
    // A dedicated worker's session (`noFetch`) has no Fetch interception: its requests are paused in the session of the frame that made it (under the same id — measured), and the
    // session is kept for what the network layer says of them, its WebSocket messages and its own bypass of service workers (the page's does not reach a worker: see applyFetch).
    const tabSession = { id: undefined, kind: 'page', url: null, targetId: t.tab?.targetId ?? null, chain: Promise.resolve() };
    const children = new Map(); // sessionId -> session (a detached one leaves the map)
    const attachedLog = []; // every child session this run held, for the result (they are all detached when the interception ends)
    const allSessions = () => [tabSession, ...children.values()];
    const inSession = (s, method, params) => liveConn.send(method, params, s.id ? { sessionId: s.id } : undefined);
    const keyOf = (sid, id) => `${sid ?? ''}|${id}`;
    const patternsNow = () => (state.ending ? [] : fetchPatterns({ blocks, armed: state.armed }));
    /**
     * Bring a session's Fetch interception to what the phase asks for; one command at a time per session, and the newest wish wins. With --block-writes the
     * page's (and a frame's) own requests are also told to bypass service workers while armed: a request a service worker answers or forwards is not stopped by
     * the page's Fetch interception (measured), and a worker that a page navigation started ignores the interception of its own requests too — bypassing
     * makes the page's requests go to the network stack, where they are paused. Turned off again when the interception is narrowed.
     * A dedicated worker's own requests are told the same in ITS session (it has no Fetch interception of its own): the page's bypass does not reach them — measured, Chrome 154, on
     * a page a service worker controls: a worker's POST went to the service worker, and the first one it forwarded after arming reached the server with a service worker a navigation started (6 runs of 6, probes and the e2e row, with --url and on an open tab); told in its own
     * session, the worker's requests were paused in its frame's session (12 of 12).
     */
    const applyFetch = (s) => {
        if (s.noFetch) {
            if (!blockWrites) return Promise.resolve();
            s.chain = s.chain.then(async () => {
                const bypass = state.armed && !state.ending;
                if (bypass !== (s.bypass ?? false)) {
                    await inSession(s, 'Network.setBypassServiceWorker', { bypass }).then(() => { s.bypass = bypass; s.bypassError = null; }, (err) => { s.bypassError = err; });
                }
            }).catch(() => {});
            return s.chain;
        }
        s.chain = s.chain.then(async () => {
            const want = patternsNow();
            const key = JSON.stringify(want);
            if (s.fetchKey === key || (want.length === 0 && s.fetchKey === undefined)) return;
            await inSession(s, 'Fetch.enable', { patterns: want });
            s.fetchKey = key;
            if (blockWrites && (s.kind === 'page' || s.kind === 'iframe')) {
                const bypass = want.length > 0 && state.armed && !state.ending;
                if (bypass !== (s.bypass ?? false)) {
                    await inSession(s, 'Network.setBypassServiceWorker', { bypass }).then(() => { s.bypass = bypass; s.bypassError = null; }, (err) => { s.bypassError = err; });
                }
            }
        }).catch((err) => { s.fetchError = err; });
        return s.chain;
    };
    /** The tab's own interception must work; a failure there is the run's failure (as before). */
    const applyTabFetch = async () => {
        await applyFetch(tabSession);
        if (tabSession.fetchError) { const e = tabSession.fetchError; tabSession.fetchError = null; throw e; }
    };
    const COVERED_KINDS = new Set(['iframe', 'service_worker']);
    // Looking for what is not covered must not hold the run up: a page stopped at an alert() does not answer Runtime.evaluate (the default wait is 30 s).
    const DETECT_TIMEOUT_MS = 3000;
    const AUTO_ATTACH = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true };
    /** A child target appeared: give it the same interception, then let it start (it waits for us). */
    const onAttached = async ({ sessionId, targetInfo: ti, waitingForDebugger }, parentSid) => {
        attachedIds.add(ti.targetId);
        // A frame this run attaches to is this tab's whatever its parent is: a frame of another site nested in a frame of this tab's own site has a parent that is no target, and discovery alone cannot say whose it is.
        if (ti.type === 'iframe') { ourFrames.add(ti.targetId); noteFrameOrigin(ti.url || iframeUrls.get(ti.targetId)); }
        const s = { id: sessionId, kind: ti.type, url: ti.url ?? '', targetId: ti.targetId, parentSid: parentSid ?? null, chain: Promise.resolve() };
        // A service worker that STARTS while we are attached (it waits for the debugger) is only watched: its requests are seen, so what leaves is reported, and
        // nothing is claimed for it. Measured for a page write that such a worker forwards from its fetch handler: Fetch.enable before it starts, right after, after a
        // pre-start and 1.2 s, after it idled — none of the 12 tries stopped it (a fetch the worker makes by itself on a message IS paused once Fetch is on). One that
        // was already running when it was attached is intercepted like the page — except that a worker a page navigation started ignores the interception of its own
        // requests although Fetch.enable succeeded in its session (measured). So no worker is claimed; the page's own requests bypass the worker while armed instead.
        const late = ti.type === 'service_worker' && waitingForDebugger;
        const cover = COVERED_KINDS.has(ti.type) && !late && !state.ending;
        const watch = late && !state.ending;
        const socketsOnly = ti.type === 'worker' && !state.ending;
        if (socketsOnly) s.noFetch = true;
        let letRun = false;
        try {
            if (watch) {
                // A service worker that starts for its installation answers no command until it runs: Network.enable in its session stayed unanswered while it waited for the debugger
                // (measured, Chrome 154). Waiting for that answer before letting it run kept the worker — and the register() of the page — stuck until the run ended, when its installation
                // and its first requests went out unseen. So it is asked and let go together: the command is processed first, and its requests are seen from its first one.
                children.set(sessionId, s);
                letRun = true; // (a worker is `late` only when it waits for the debugger)
                await Promise.all([inSession(s, 'Network.enable', { maxPostDataSize: 65536 }), inSession(s, 'Runtime.runIfWaitingForDebugger', {}).catch(() => {})]);
            } else if (cover || socketsOnly) {
                children.set(sessionId, s);
                if (cover) attachedLog.push(s);
                await inSession(s, 'Network.enable', socketsOnly ? {} : { maxPostDataSize: 65536 });
                if (cover || socketsOnly) await applyFetch(s); // (a dedicated worker: its own bypass of service workers, before it is let run)
                if ((cover && ti.type === 'iframe') || socketsOnly) await inSession(s, 'Target.setAutoAttach', AUTO_ATTACH).catch(() => {}); // frames / workers inside it
            }
        } catch (err) {
            s.fetchError ??= err;
        } finally {
            // Whatever happened, the child must not be left waiting for a debugger that will not come. Other kinds are not ours.
            if (waitingForDebugger && !letRun) await inSession(s, 'Runtime.runIfWaitingForDebugger', {}).catch(() => {});
            if (!cover && !watch && !socketsOnly) await liveConn.send('Target.detachFromTarget', { sessionId }).catch(() => {});
        }
    };
    /**
     * The sessions in which the CORS preflight of a request made in session `sid` may be reported: its own, and — for a dedicated worker's request — that of the frame that made the worker
     * (measured, Chrome 154: the worker's request in its own session, its preflight and the pause of both in the frame's), through the workers in between. null: the tab's own session.
     * Taken when the request is reported: the sessions of workers and frames are gone from `children` by the end of the run.
     */
    const preflightSessions = (sid) => {
        const out = [sid ?? null];
        for (let c = sid ? children.get(sid) : null; c?.kind === 'worker'; c = c.parentSid ? children.get(c.parentSid) : null) out.push(c.parentSid ?? null);
        return out;
    };
    /** What this run holds a working interception session for (a service worker never counts: what it sends itself is not reliably stopped). */
    const coveredTargets = () => new Set([...children.values()].filter((s) => s.kind !== 'service_worker' && s.fetchKey !== undefined && !s.fetchError && !s.bypassError).map((s) => s.targetId));
    const noteFrameOrigin = (u) => { try { const o = new URL(u).origin; if (o !== 'null' && o !== siteOrigin) frameOriginsSeen.add(o); } catch { /* no address yet, or not a URL */ } };
    /** Is this iframe target one of this tab's: a child of the tab or of one of its frames, or one this run attached to (which also holds for a frame nested in a frame that is no target). */
    const isOurFrame = (ti) => ourFrames.has(ti.targetId) || (Boolean(ti.parentFrameId) && (ti.parentFrameId === t.tab?.targetId || ourFrames.has(ti.parentFrameId)));
    const originsOfFrames = (targetInfos) => {
        const origins = new Set(frameOriginsSeen); // (a frame that attached while it waited for the debugger had no address yet, and one that has gone is in no list: discovery saw both)
        const add = (u) => { try { const o = new URL(u).origin; if (o !== 'null' && o !== siteOrigin) origins.add(o); } catch { /* not a URL */ } };
        for (const c of attachedLog) if (c.kind === 'iframe') add(c.url);
        for (const ti of targetInfos ?? []) if (ti.type === 'iframe' && isOurFrame(ti)) add(ti.url);
        return [...origins];
    };
    /**
     * The item that names a worker that appeared while armed and that no target list named — or null when it is not this run's business. Discovery is browser-wide: a worker is this
     * run's when its origin is the site's, the origin of a frame of this tab (frames of other sites are attached, so their addresses are known), of the same site as the site, a frame or a page
     * this tab has been at (R1 of the second review: a frame of the same site and another origin is in the page's process and no target, a page the tab navigated to has another origin: what
     * starts the worker is not told, so the site decides), or cannot be told (a data: script, an address that is no URL: it may be the page's). A dedicated worker the run attached to is
     * covered — its requests are paused with its frame's. The item carries the origin only: a script's path or a data: URL's text is not kept.
     */
    const workerItem = (id, w, targetInfos) => {
        if (w.type === 'worker' && attachedIds.has(id)) return null;
        let origin = null;
        let scheme = null;
        try { const u = new URL(w.url); origin = u.origin; scheme = u.protocol; } catch { /* not a URL */ }
        // (an origin that is 'null' is a data: script's, which may be the page's; an extension's chrome-extension: worker has one too and is nobody's business here — extensions' service
        // workers start and stop all the time)
        const unknown = origin === null || scheme === 'data:';
        const frameOrigins = originsOfFrames(targetInfos);
        const ofSite = origin === siteOrigin;
        const ofFrame = !ofSite && !unknown && frameOrigins.includes(origin);
        const ofRelated = !ofSite && !ofFrame && !unknown && relatedTo(origin, [...tabOrigins, ...frameOrigins]);
        if (!ofSite && !ofFrame && !ofRelated && !unknown) return null;
        const what = WORKER_KINDS[w.type];
        const whose = ofSite ? 'of the site' : unknown ? 'of unknown origin' : ofFrame ? 'of a frame of this tab' : 'of a related origin';
        const state = `${w.type === 'worker' ? 'not attached, ' : ''}${w.destroyedAt ? 'already gone' : 'started while armed'}`;
        const why = {
            shared_worker: 'Fetch interception does not stop a shared worker\'s requests (measured), and its network events are not reported here: what it sent was neither stopped nor seen',
            service_worker: SERVICE_WORKER_REASON,
            worker: 'this run did not attach to it, so nothing says that its requests were paused',
        }[w.type];
        return {
            kind: `${what} ${whose} (${state})`, reason: `a ${what} that started while armed${w.destroyedAt ? ' and ended again before the window did' : ''}${ofRelated ? ` — ${RELATED_WHY}` : ''}: ${why}`,
            targetId: id, url: origin ?? 'null', createdAt: w.createdAt, destroyedAt: w.destroyedAt,
        };
    };
    const unchecked = (what, err) => ({ kind: `could not check: ${what}`, reason: `the check did not answer (${String(err?.message ?? err)}); treat what it looks for as not covered`, targetId: null, url: '' });
    /**
     * What this run cannot intercept, as far as the tab's own connection can tell (see uncoveredTargets), a service worker that controls the page, windows that
     * opened and closed again, frames that went away, open WebSockets — and the checks that did not answer.
     */
    const findUncovered = async (conn) => {
        const found = [];
        if (autoAttach && !autoAttach.on) {
            found.push({ kind: 'frames of other sites and service workers', reason: `they could not be attached (Target.setAutoAttach: ${autoAttach.error})`, targetId: null, url: '' });
        }
        if (discover && !discover.on) found.push(unchecked('windows this tab opened, and workers, that came and went again (Target.setDiscoverTargets)', discover.error));
        if (tabSession.bypassError) found.push({ kind: 'service workers are not bypassed', reason: `Network.setBypassServiceWorker failed (${String(tabSession.bypassError?.message ?? tabSession.bypassError)}): a service worker may answer the page's requests without the interception seeing them`, targetId: null, url: '' });
        for (const w of [...children.values()].filter((c) => c.kind === 'worker' && c.bypassError)) {
            found.push({ kind: 'dedicated worker not bypassing service workers', reason: `Network.setBypassServiceWorker failed in its session (${String(w.bypassError?.message ?? w.bypassError)}): a service worker that controls it may take its requests, and what that forwards is not reliably stopped`, targetId: w.targetId ?? null, url: w.url ? pathOnly(w.url) : '' });
        }
        let listed = [];
        try {
            const { targetInfos } = await conn.send('Target.getTargets', {}, { timeoutMs: DETECT_TIMEOUT_MS });
            listed = targetInfos ?? [];
            found.push(...uncoveredTargets(targetInfos, { tabId: t.tab?.targetId, origin: siteOrigin, covered: coveredTargets(), frameOrigins: originsOfFrames(targetInfos), related: [...tabOrigins], frameIds: ourFrames }));
        } catch (err) { found.push(unchecked('the targets of this tab and site (Target.getTargets)', err)); }
        // a worker the target list names and discovery saw being created: when it started, and (filled in when it goes) when it ended
        for (const u of found) {
            const w = u.targetId ? workersSeen.get(u.targetId) : null;
            if (!w) continue;
            u.createdAt = w.createdAt;
            u.destroyedAt = w.destroyedAt;
            if (!namedWorkers.has(u.targetId)) namedWorkers.set(u.targetId, u);
        }
        try {
            // A service worker that controls the page but is not running is no target; Chrome starts it when it is needed, and what it sends itself is not stopped.
            const r = await conn.send('Runtime.evaluate', { expression: 'navigator.serviceWorker && navigator.serviceWorker.controller ? navigator.serviceWorker.controller.scriptURL : null', returnByValue: true }, { timeoutMs: DETECT_TIMEOUT_MS });
            const scriptUrl = r?.result?.value;
            if (typeof scriptUrl === 'string' && !found.some((u) => u.kind.startsWith('service worker'))) {
                found.push({ kind: 'service worker controlling this page', reason: `it is not running now; ${SERVICE_WORKER_REASON}`, targetId: null, url: pathOnly(scriptUrl) });
            }
        } catch (err) { found.push(unchecked('the service worker that controls this page', err)); }
        for (const [id, w] of openedWindows) {
            if (found.some((u) => u.targetId === id)) continue; // (a window that is still open was named by Target.getTargets)
            if (w.closed) found.push({ kind: w.opener ? 'window opened by this tab (already closed)' : 'new window while armed (opener not known, already closed)', reason: `${w.opener ? 'a window this tab opened' : 'a window that appeared while armed, opened by someone this tab does not know (a noopener popup, or another tab)'} that closed again before the window ended: what it sent was not stopped and cannot be seen now`, targetId: id, url: pathOnly(w.url) });
            else if (!w.opener) found.push({ kind: 'new window while armed (opener not known)', reason: 'a window that appeared while armed and has no opener this tab knows (a noopener popup, or another tab): its requests are not seen by this connection', targetId: id, url: pathOnly(w.url) });
        }
        // Workers that appeared after arming began and are in no list — they ended before it was asked — or that the list did not name: a SharedWorker started by an iframe that was
        // removed, by a page that navigated on. (One that the list named, here or at arming, is named once.)
        for (const [id, w] of workersSeen) {
            if (found.some((u) => u.targetId === id) || uncovered.some((u) => u.targetId === id)) continue;
            const item = workerItem(id, w, listed);
            if (item) { found.push(item); namedWorkers.set(id, item); }
        }
        // (a frame that was attached while it waited for the debugger has no address yet: Chrome reports an empty url then)
        const namesOf = (list) => { const names = [...new Set(list.map((g) => (g.url ? pathOnly(g.url) : '')).filter(Boolean))]; return names.length > 0 ? names.join(', ') : 'address not known'; };
        const byPage = goneFrames.filter((g) => !g.leaving);
        if (byPage.length > 0) {
            found.push({ kind: 'frame closed while armed', reason: `${byPage.length} frame(s) of other sites went away during the window (${namesOf(byPage)}): a request one sent in its last moments (pagehide, unload) is released by Chrome and may not be in this result`, targetId: null, url: '' });
        }
        const byLeaving = goneFrames.filter((g) => g.leaving && !leftFrameIds.has(g.targetId)); // (a frame this run navigated away itself, under its own interception, is no loss)
        if (byLeaving.length > 0) {
            found.push({ kind: 'frame closed when the run left the page', reason: `${byLeaving.length} frame(s) of other sites went with the page when this run left the tab it opened (${namesOf(byLeaving)}): a request one sent in its last moments (pagehide, unload) is released by Chrome and may not be in this result`, targetId: null, url: '' });
        }
        for (const w of sockets.values()) {
            found.push({ kind: WEBSOCKET_KIND, reason: 'messages sent over it are not requests and cannot be stopped; those sent after arming are counted in blockWrites.websocketFrames', targetId: null, url: pathOnly(w.url) });
        }
        return found;
    };
    const say = (list, when) => ctx.note(`[UNCOVERED]${when} ${list.length} item(s) are outside the interception or could not be checked; what they send is neither stopped nor seen, and may reach the platform: `
        + list.map((u) => `${u.kind}${u.url ? ` ${u.url}` : ''}${u.targetId ? ` (target ${String(u.targetId).slice(0, 8)})` : ''}`).join('; '));
    /**
     * End the interception without letting go of anything that is still paused. Chrome lets a paused request go when the interception ends
     * (Fetch.disable) or the connection closes. What is measured (Chrome 154): a Fetch.requestPaused for a request Chrome paused BEFORE it applied the
     * narrowing can arrive AFTER the answer to the narrowing (in a third of storm rounds; 0.1 to 12 ms later on a busy machine), and a single write made
     * 0.5–1.5 ms before the narrowing was released by a Fetch.disable that followed at once in up to 45% of trials. Answers and events are not ordered against
     * each other. So, in this order: narrow every session (nothing new is paused; the decision `armed` stays on, so what still arrives is failed), wait until
     * no paused request has been reported for a quiet moment, wait for every answer sent, take one more round trip (Network.disable — it is what made a
     * single late write safe in 540 of 540 trials, and nothing but this comment and a test pins it), wait for the answers of what came meanwhile, and only then
     * disable. Nothing here is a proof; it is a margin that was measured.
     */
    const endInterception = async (conn) => {
        if (intercepting) {
            // From here a request the network layer reports belongs to "after the window": Chrome stops pausing when it processes the narrowing,
            // which is before the answer gets here, and what was sent in between must not be called an escape. Requests Chrome paused before that
            // are still answered (the decision `armed` stays on) and are not affected by this label.
            state.ending = true;
            state.phase = 'after';
            await Promise.all(allSessions().map(applyFetch));
            const quietMs = ctx.quietMs ?? 40;
            const capAt = Date.now() + drainMs;
            let quietUntil = Date.now() + quietMs;
            while (Date.now() < Math.min(quietUntil, capAt)) {
                await new Promise((resolve) => setTimeout(resolve, 5));
                quietUntil = Math.max(quietUntil, lastPausedAt + quietMs);
            }
            await settle();
        }
        await Promise.all(allSessions().map((s) => inSession(s, 'Network.disable', {}).catch(() => {})));
        if (intercepting) {
            await settle();
            await Promise.all(allSessions().filter((s) => s.fetchKey !== undefined).map((s) => inSession(s, 'Fetch.disable', {}).catch(() => {})));
        }
        if (discover?.on) await conn.send('Target.setDiscoverTargets', { discover: false }).catch(() => {});
        if (autoAttach?.on) await conn.send('Target.setAutoAttach', { autoAttach: false, waitForDebuggerOnStart: false, flatten: true }).catch(() => {});
    };
    // Ctrl-C while the normal end is still waiting for an answer waits for the same end (memoised) instead of starting a second one or returning early: the process would exit and
    // Chrome would let the request go. (A run that FAILS while armed also waits for it, unless the interrupt hook has already started it.)
    let teardownDone = false;
    const teardown = (conn) => (teardownRun ??= endInterception(conn).finally(() => { teardownDone = true; }));
    let finished = false; // the final file is written: an interrupt after that (--url is still closing its tab) must not replace it

    /** A paused request: fail it (a write after arming, or a --block text), or let it go on (a read). */
    const onPaused = (p, sid) => {
        lastPausedAt = Date.now();
        const s = (sid ? children.get(sid) : tabSession) ?? { id: sid };
        const rq = p.request ?? {};
        // (signal 4 of notSentReason: whatever is done with the request, a paused event that carried its network id — or, without one, its method and address — is remembered)
        if (p.networkId) pausedIds.add(p.networkId); else pausedAnon.add(writeKey(rq.method, rq.url));
        const nkey = p.networkId ? keyOf(sid, p.networkId) : null;
        // The hop of this paused request is the latest one the network layer has reported for its id (its event comes first: measured); an earlier hop that was not paused
        // (sent before arming, or not matching a --block text) stays what it was. A paused event that is first to arrive counts as hop 0.
        // (a dedicated worker's request is paused in its frame's session under the id the worker's own session reported it with: its hops are counted there)
        const hop = nkey ? Math.max((netHops.get(nkey) ?? workerHops.get(p.networkId) ?? 1) - 1, 0) : 0;
        const decision = pauseAction({ method: rq.method, url: rq.url, type: p.resourceType, blocks, writesArmed: state.armed, logoutGuard: state.logoutGuard, siteId: site.id });
        if (decision.action === 'continue') {
            inSession(s, 'Fetch.continueRequest', { requestId: p.requestId })
                .catch((err) => quiet(`[BLOCK_FAILED] could not let a read go on (${err.message}); the page may stall`));
            return;
        }
        const entry = {
            type: p.resourceType, method: rq.method, url: redactUrl(rq.url), headers: withoutCredentials(rq.headers), ...bodyOf(rq),
            pattern: decision.pattern, reason: decision.reason, ...(sid ? { context: { kind: s.kind ?? 'child', url: s.url ? pathOnly(s.url) : null } } : {}), ...(state.leaving ? { leaving: true } : {}), answered: null,
        };
        blocked.push(entry);
        if (s.kind === 'service_worker') swBlocked.set(`${rq.method} ${rq.url}`, (swBlocked.get(`${rq.method} ${rq.url}`) ?? 0) + 1);
        if (nkey) { interceptedIds.add(`${nkey}#${hop}`); interceptedRaw.add(`${p.networkId}#${hop}`); }
        // A navigation (a form post) is answered 204 No Content: nothing is sent and the page stays where it is. Failing it would
        // replace the page by an error page (chrome-error://chromewebdata/) and lose its state.
        const navigation = p.resourceType === 'Document';
        const answer = navigation
            ? inSession(s, 'Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 204, responseHeaders: [] })
            : inSession(s, 'Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' });
        // The line that says "nothing was sent" is printed once the browser has confirmed the answer, not when it is sent.
        const where = sid ? ` (in ${{ iframe: 'an iframe', service_worker: 'a service worker' }[s.kind] ?? 'a child target'})` : '';
        // (a request the logout guard of a script stopped says what it is: the one the operator must know about even when everything else went to plan)
        const guarded = decision.reason === 'logout' ? ` — ${logoutRequest(rq.url ?? '', site.id, p.resourceType)?.why ?? 'a logout request'}: the page tried to end the session, the logout guard of the script stopped it` : '';
        const settled = answer.then(
            () => { entry.answered = true; if (nkey) stoppedKeys.add(nkey); quiet(`[BLOCKED] ${rq.method} ${pathOnly(rq.url)}${where} — recorded and ${navigation ? 'answered 204 (the page stays)' : 'failed'}, nothing sent to the platform${guarded}`); },
            (err) => {
                entry.answered = false;
                entry.answerError = String(err?.message ?? err);
                quiet(`[RELEASED] ${rq.method} ${pathOnly(rq.url)}${where} — could not be ${navigation ? 'answered' : 'failed'} (${entry.answerError}); it may have reached the platform`);
            },
        ).finally(() => pending.delete(settled));
        pending.add(settled);
    };

    // The file: a placeholder from the moment the run starts to intercept (a run that is killed leaves it, not the previous run's result), the result at the
    // end, a copy elsewhere when the path stopped working. Nothing of it goes to stdout: the recording holds bodies.
    const startRecording = () => {
        if (!opts.out || !recordsValues || recordingStarted) return;
        recordingStarted = true;
        try {
            writePrivate(opts.out, `${JSON.stringify({ status: 'running', pid: process.pid, startedAt: new Date().toISOString(), note: 'this run has not finished; if the file still says so, it was killed (SIGKILL, a crash) and recorded nothing here' }, null, 2)}\n`);
        } catch (err) {
            quiet(`[WARN] could not write ${opts.out} at the start (${err.message}); the result is written at the end, to a copy in the temp directory if this path still does not work`);
        }
    };
    /** Write the recording. Returns where it is now (the --out path, or the copy in the temp directory), or null when it could not be written anywhere. */
    const persist = (result, label) => {
        const w = writeRecording(opts.out, `${JSON.stringify(result, null, 2)}\n`);
        if (w.path === null) {
            quiet(`[SAVE_FAILED] could not write ${opts.out} (${w.error?.message}), nor a copy in the temp directory (${w.fallbackError?.message}); what was recorded is lost`);
            return null;
        }
        if (w.fallback) quiet(`[SAVE_FAILED] could not write ${opts.out} (${w.error?.message}); a copy was written to ${w.path}`);
        else quiet(`wrote ${opts.out}${label ? ` (${label})` : ''}`);
        return w.path;
    };

    const attach = async (conn) => {
        liveConn = conn;
        if (opts.url) takeLock(); // (a refusal here ends the run like any other failure: the tab it opened is closed by the finally)
        conn.ws?.addEventListener?.('close', () => {
            if (state.closing) return;
            lostAt ??= Date.now();
            if (intercepting) ctx.note('[CONNECTION_LOST] the connection to the tab closed: nothing intercepts its requests any more, and a request paused at that moment was let go. Stop operating this tab.');
        });
        if (intercepting) {
            // Pause at the request stage. A request that matches a --block text, or a write after arming, is recorded and failed:
            // nothing reaches the platform. Every other paused request is let go on, or the page would hang.
            conn.on('Fetch.requestPaused', onPaused);
            // The --block texts are watched from the start; --block-writes only once it is armed.
            if (blocks.length > 0) await applyTabFetch();
        }
        conn.on('Network.requestWillBeSent', (p, sid) => {
            // (the CORS preflight of a request is reported as a request of its own whose initiator names the request it is for: what becomes of it decides whether that request is sent — signal 1 of notSentReason;
            // the session is kept: a preflight reported in another session than the request's is not known to be its own)
            if (intercepting && p.initiator?.type === 'preflight' && typeof p.initiator.requestId === 'string') {
                const list = preflightsFor.get(p.initiator.requestId) ?? [];
                list.push({ key: keyOf(sid, p.requestId), sid: sid ?? null }); // (a preflight that is reported twice — it was redirected — is two records, and two are not ONE: see notSentReason)
                preflightsFor.set(p.initiator.requestId, list);
            }
            // A dedicated worker's requests are reported in its own session, and paused in the session of the frame that made the worker, under the same id (measured): they are
            // tracked here like the page's, and one paused there is recognised by that id (see onPaused). They used to be dropped — a worker's write that was not paused was not even seen.
            const ofWorker = Boolean(sid) && children.get(sid)?.kind === 'worker';
            const nkey = keyOf(sid, p.requestId);
            const hop = netHops.get(nkey) ?? 0;
            netHops.set(nkey, hop + 1);
            if (ofWorker) workerHops.set(p.requestId, hop + 1);
            // With --block or --block-writes, every non-GET request the tab sends is tracked: the ones the interception layer
            // never paused are the ones that left the browser.
            if (intercepting && p.request && !READ_METHODS.has(p.request.method)) {
                lastWriteAt = Date.now();
                const key = `${nkey}#${hop}`;
                seenWrites.set(key, {
                    requestId: key, type: p.type ?? null, method: p.request.method, url: p.request.url, via: sid ? (children.get(sid)?.kind ?? 'child') : 'page',
                    phase: state.phase, pattern: blockedBy(p.request.url ?? '', blocks), nkey, hop, raw: p.requestId, sessions: preflightSessions(sid),
                    // (a dedicated worker whose own session bypassed service workers when it made the request: no service worker had it — see the credit in buildResult)
                    bypassing: ofWorker && children.get(sid)?.bypass === true,
                });
            }
            if (ofWorker) return; // (the recording of names keeps the page's requests and its frames', as it did)
            if (!opts['all-types'] && p.type !== 'XHR' && p.type !== 'Fetch') return;
            const url = p.request?.url;
            if (typeof url !== 'string' || (opts.filter && !url.includes(opts.filter))) return;
            reqs.set(nkey, {
                requestId: p.requestId, sid, type: p.type, method: p.request.method, url,
                headers: p.request.headers ?? {}, postData: p.request.postData ?? null,
                hasPostData: Boolean(p.request.hasPostData),
            });
        });
        conn.on('Network.responseReceived', (p, sid) => {
            const r = reqs.get(keyOf(sid, p.requestId));
            if (r) { r.status = p.response?.status; r.mimeType = p.response?.mimeType; }
            if (intercepting) {
                responded.add(keyOf(sid, p.requestId));
                if (Number.isInteger(p.response?.status)) answers.set(keyOf(sid, p.requestId), p.response.status);
            }
        });
        conn.on('Network.loadingFinished', (p, sid) => {
            const r = reqs.get(keyOf(sid, p.requestId));
            if (r) r.finished = true;
        });
        if (intercepting) {
            // (what the network stack sends is reported here, also for a request that waited for its CORS preflight: one the page started before arming and the browser sent while armed went out unpaused)
            conn.on('Network.requestWillBeSentExtraInfo', (p) => { sentAt.set(p.requestId, state.phase); });
            // (the failure of a request and of its preflight are both kept as they are reported; which of them came first is of no matter — see notSentReason)
            conn.on('Network.loadingFailed', (p, sid) => {
                failures.set(keyOf(sid, p.requestId), { errorText: typeof p.errorText === 'string' ? p.errorText : null, corsError: typeof p.corsErrorStatus?.corsError === 'string' ? p.corsErrorStatus.corsError : null });
            });
        }
        if (blockWrites) {
            conn.on('Target.attachedToTarget', (p, parent) => { onAttached(p, parent).catch(() => {}); });
            conn.on('Target.detachedFromTarget', (p) => {
                const c = children.get(p.sessionId);
                // a frame of another site that goes away while armed: what it sent in its last moments may have been released, or never seen
                if (c && c.kind === 'iframe' && c.fetchKey !== undefined && state.armed && !state.ending) goneFrames.push({ url: c.url, targetId: c.targetId, leaving: state.leaving });
                children.delete(p.sessionId);
            });
            // Windows this tab opens are targets of their own; one that opens and closes again is only visible while it lives, so it is noted when it appears. A window opened
            // with noopener has no opener to recognise it by: any page target that appears while armed and is not this tab is noted too, as one whose opener is not known
            // (the first burst of targetCreated events, sent when discovery is switched on, describes what existed before and is not armed yet).
            // The same events tell when a worker appears and goes (a SharedWorker started by an iframe that is removed while armed is in no target list by the end), and what a frame of
            // another site is called while it lives (the origin of the workers it starts).
            const noteFrame = (ti) => {
                if (ti.type !== 'iframe' || !ti.targetId) return;
                if (ti.url) iframeUrls.set(ti.targetId, ti.url);
                if (!isOurFrame(ti)) return; // a frame of another tab (or one whose parent is not known: it is this tab's when the run attaches to it)
                ourFrames.add(ti.targetId);
                noteFrameOrigin(iframeUrls.get(ti.targetId));
            };
            conn.on('Target.targetCreated', (p) => {
                const ti = p.targetInfo;
                if (!ti?.targetId || ti.targetId === t.tab?.targetId) return;
                noteFrame(ti);
                if (WORKER_KINDS[ti.type]) {
                    if (state.armed && !state.ending) workersSeen.set(ti.targetId, { type: ti.type, url: ti.url ?? '', createdAt: nowIso(), destroyedAt: null });
                    return;
                }
                if (ti.type !== 'page') return;
                if (t.tab?.targetId && ti.openerId === t.tab.targetId) openedWindows.set(ti.targetId, { url: ti.url ?? '', closed: false, opener: true });
                else if (state.armed && !state.ending) openedWindows.set(ti.targetId, { url: ti.url ?? '', closed: false, opener: false });
            });
            conn.on('Target.targetInfoChanged', (p) => {
                const ti = p.targetInfo;
                if (ti?.targetId && ti.targetId === t.tab?.targetId) { noteTabUrl(ti.url); tabHref = ti.url ?? tabHref; } // (the tab navigated: the page it is on now starts workers of its own origin)
                const o = openedWindows.get(ti?.targetId);
                if (o) o.url = ti.url ?? o.url;
                const w = workersSeen.get(ti?.targetId);
                if (w && ti.url) w.url = ti.url; // (a worker's address is empty when it is created, and set a moment later)
                noteFrame(ti ?? {});
            });
            conn.on('Target.targetDestroyed', (p) => {
                const o = openedWindows.get(p.targetId);
                if (o) o.closed = true;
                const w = workersSeen.get(p.targetId);
                if (w && w.destroyedAt === null) {
                    w.destroyedAt = nowIso();
                    const item = namedWorkers.get(p.targetId);
                    if (item) item.destroyedAt = w.destroyedAt;
                }
            });
            conn.on('Network.webSocketCreated', (p, sid) => { sockets.set(keyOf(sid, p.requestId), { url: p.url ?? '' }); });
            conn.on('Network.webSocketClosed', (p, sid) => { sockets.delete(keyOf(sid, p.requestId)); });
            conn.on('Network.webSocketFrameSent', (p, sid) => {
                // (opcode 1 text, 2 binary; control frames are not messages) — counted while the window is armed
                if (state.phase !== 'armed' || ![1, 2].includes(p.response?.opcode)) return;
                const key = keyOf(sid, p.requestId);
                const w = socketFrames.get(key) ?? { url: sockets.get(key)?.url ?? '', frames: 0, bytes: 0 };
                w.frames += 1;
                const payload = String(p.response?.payloadData ?? '');
                w.bytes += p.response?.opcode === 2 ? Buffer.from(payload, 'base64').length : Buffer.byteLength(payload); // (a binary frame's payloadData is base64)
                socketFrames.set(key, w);
            });
        }
        await conn.send('Network.enable', { maxPostDataSize: 65536 });
        if (blockWrites) {
            // Frames of other sites, service workers and dedicated workers are separate targets with their own requests: attach to them (they wait for us at their start).
            autoAttach = await conn.send('Target.setAutoAttach', AUTO_ATTACH).then(() => ({ on: true }), (err) => ({ on: false, error: String(err?.message ?? err) }));
            discover = await conn.send('Target.setDiscoverTargets', { discover: true }).then(() => ({ on: true }), (err) => ({ on: false, error: String(err?.message ?? err) }));
        }
        startRecording();
    };
    let landing = null;
    let captured = [];
    const hostPath = (href) => { try { const u = new URL(href); return { host: u.host, path: u.pathname }; } catch { return { host: null, path: String(href) }; } };
    // (statuses: the answers the network layer reported for them — an answer means that the request left the browser)
    const grouped = (list) => groupCaptured(list.map((w) => ({ type: w.type, method: w.method, url: w.url, status: w.status })));
    const membersOf = (list, g) => list.filter((w) => { const hp = hostPath(w.url); return w.method === g.method && hp.host === g.host && hp.path === g.path; });
    /**
     * The same groups, each with where the requests came from (`via`: page, iframe, service_worker, …): what a worker sends on its own — its analytics, mostly — is told apart from what the page sent;
     * and `failures`: what the network layer said of the ones that failed (Chrome's error, and its CORS error) — a failure alone does not say that a request did not leave.
     */
    const groupedVia = (list) => grouped(list).map((g) => {
        const members = membersOf(list, g);
        return { ...g, via: [...new Set(members.map((w) => w.via ?? 'page'))].sort(), failures: [...new Set(members.map((w) => w.failure).filter(Boolean))].sort() };
    });
    /**
     * What the record says about the script (a run with --script only): refused — { ran: false, reason } —, the driver's own account of how it went (driverRecord: a closed list of fields), or, when
     * the file is written while the script is still under way (Ctrl-C, a failure) or the driver has not returned, only that: { ran: true, finished: false }.
     */
    const driverBlock = () => {
        if (driverState.phase === 'done') return driverRecord(driverState.result, driver);
        if (driverState.phase === 'running') return { ran: true, finished: false, note: 'the script had not returned when this was written: the run was interrupted or failed while it ran, or the driver did not stop in time' };
        return { ran: false, reason: driverState.reason ?? 'the run ended before the interception was armed, so the script never started' };
    };
    /** What was found out, as a result object plus the facts the notes and the exit code are made of. */
    const buildResult = ({ interrupted = false, failed = null } = {}) => {
        const result = {
            ...(recordsValues ? { sensitive: SENSITIVE } : {}),
            site: site.id, seconds, filter: opts.filter ?? null,
            ...(landing ? { landing } : {}),
            ...(interrupted ? { interrupted: true } : {}),
            ...(prepared ? { driver: driverBlock() } : {}),
            requests: captured.length, endpoints: groupCaptured(captured),
        };
        if (withValues) {
            result.raw = captured.map((r) => ({
                type: r.type, method: r.method, url: r.url, status: r.status ?? null, requestHeaders: withoutCredentials(r.headers),
                requestBody: r.postData, responseBody: r.responseBody ?? null,
            }));
            // (an interrupted run does not go and ask the browser for the bodies it left out)
            if (interrupted) result.rawIncomplete = 'the run was interrupted: request bodies that need a round trip and the answers were not fetched';
        }
        // (a logout request that this run failed logged nobody out: only what left the browser counts)
        const logoutCalls = logoutCallsIn(captured.filter((r) => !stoppedKeys.has(keyOf(r.sid, r.requestId))));
        if (logoutCalls.length > 0) result.logoutCalls = logoutCalls;
        const facts = { beforeArming: [], afterWindow: [], escaped: [], released: [], takenOver: [], left: [], notSent: [], answered: 0, frames: [], notCovered: [], logoutCalls };
        if (intercepting) {
            // What the network layer said about each request after it reported it — of its last hop only (an earlier hop was answered with a redirect): its answer, its failure, whether the
            // browser refused it before it left (notSentReason: judged here, at the end, from all that was reported — the four signals), whether the network stack sent it while armed although the page
            // had started it before.
            const preflightFacts = (key) => ({ status: answers.get(key) ?? null, failure: failures.get(key) ?? null, stopped: stoppedKeys.has(key) });
            for (const w of seenWrites.values()) {
                const hops = netHops.get(w.nkey) ?? 1;
                const last = w.hop === hops - 1;
                const failed = last ? failures.get(w.nkey) ?? null : null;
                const answered = last ? answers.get(w.nkey) ?? null : null;
                w.status = answered ?? undefined;
                w.failure = failureText(failed);
                w.notSent = last ? notSentReason({
                    hops, failed, responded: responded.has(w.nkey), sent: sentAt.has(w.raw),
                    paused: pausedIds.has(w.raw) || pausedAnon.has(writeKey(w.method, w.url)),
                    preflights: (preflightsFor.get(w.raw) ?? []).filter((pf) => w.sessions.includes(pf.sid)).map((pf) => preflightFacts(pf.key)),
                }) : null;
                w.sentPhase = last ? sentAt.get(w.raw) : undefined;
            }
            // (a dedicated worker's request that was paused, in its frame's session, is known by its id there)
            const intercepted = new Set(interceptedIds);
            for (const w of seenWrites.values()) if (w.via === 'worker' && interceptedRaw.has(`${w.raw}#${w.hop}`)) intercepted.add(w.requestId);
            const reconciled = reconcileWrites([...seenWrites.values()], intercepted);
            const { beforeArming, afterWindow, notSent } = reconciled;
            // A page request that a service worker took over is seen by the page (not paused: it goes to the worker), and the worker then makes its
            // own request, which is intercepted in the worker's session. When that same write was intercepted there, it did not leave — one intercepted
            // worker request explains ONE page request (a second identical write is not explained by the first).
            const credit = new Map(swBlocked);
            const takenOver = [];
            for (const w of reconciled.escaped) {
                if (w.via !== 'page' && w.via !== 'worker') continue; // (a dedicated worker's request goes to the service worker that controls it just as the page's does)
                // ... unless the worker's own session was told to bypass service workers when it made the request (it is, while armed: the page's bypass does not reach it): no service worker had it, so a write of
                // the same address that a service worker session stopped is another request, and this one went out. Only a worker whose bypass failed, or that was not bypassing yet, can have been taken over.
                if (w.via === 'worker' && w.bypassing) continue;
                const k = `${w.method} ${w.url}`;
                if ((credit.get(k) ?? 0) > 0) { credit.set(k, credit.get(k) - 1); takenOver.push(w); }
            }
            let escaped = reconciled.escaped.filter((w) => !takenOver.includes(w));
            // A service worker that was not intercepted shows the same write twice: the page's request to the worker and the worker's own. It is one write.
            const workerLegs = new Set(escaped.filter((w) => w.via === 'service_worker').map((w) => `${w.method} ${w.url}`));
            escaped = escaped.filter((w) => w.via === 'service_worker' || !workerLegs.has(`${w.method} ${w.url}`));
            // Paused and recorded, but the answer that fails it did not go through: Chrome lets it go (or may have).
            const notFailed = blocked.filter((b) => b.answered !== true);
            const released = notFailed.map((b) => ({ type: b.type, method: b.method, url: b.url, via: b.context?.kind ?? 'page' }));
            const frames = [...socketFrames.values()].map((w) => ({ url: w.url ? pathOnly(w.url) : null, frames: w.frames, bytes: w.bytes }));
            Object.assign(facts, { beforeArming, afterWindow, escaped, released, takenOver, left: [...beforeArming, ...afterWindow, ...escaped, ...released], notSent, answered: blocked.length - notFailed.length, frames });
            result.blocked = groupCaptured(blocked);
            result.blockedRaw = blocked;
            // Every non-GET request the tab sent that was not intercepted: it left the browser.
            result.notBlocked = grouped(facts.left);
            // The ones the network layer reported that the browser refused before they left (their CORS preflight did not succeed: why says how) — neither paused nor sent, not escapes.
            result.notSent = groupedVia(notSent).map((g) => ({ ...g, why: [...new Set(membersOf(notSent, g).map((w) => w.notSent))].sort() }));
            if (blocks.length > 0) result.block = blocks;
            if (blockWrites) {
                // What the interception did NOT cover in this run, in words: the kinds found, and what the run itself saw go wrong.
                const notCovered = [...new Set(uncovered.map((u) => u.kind))];
                if (!state.armedConfirmed) notCovered.unshift('the window was never armed: nothing but the --block texts was intercepted');
                if (failed) notCovered.push(`the run failed (${failed}): what happened after that is not known`);
                if (interrupted && state.armedConfirmed) notCovered.push('the run was interrupted: what appeared after arming was not looked for at the end');
                const framesSent = frames.reduce((n, w) => n + w.frames, 0);
                if (framesSent > 0) notCovered.push(`WebSocket messages sent after arming (${framesSent} over ${frames.length} connection(s))`);
                if (escaped.length > 0) notCovered.push(`${escaped.length} request(s) that escaped`);
                if (released.length > 0) notCovered.push(`${released.length} request(s) that could not be failed`);
                if (lostAt !== null) notCovered.push('the connection to the tab was lost');
                if (leftPage && !leftPage.navigated) notCovered.push(`the tab this run opened was closed without having been left under the interception (${leftPage.error}): what its pagehide / unload handlers sent as it closed was not stopped`);
                // (the driver is part of what the window must cover: one that was still going, or whose last press or key was not confirmed released, may have sent what nothing intercepted)
                if (prepared && (driverState.phase === 'running' || driverNotStopped)) notCovered.push('the page driver had not stopped when the interception ended (it was told to stop first): what it sends from here on is not intercepted');
                if (prepared && driverState.phase === 'done' && driverState.result?.cleanup?.gestureOpen === true) notCovered.push('the driver could not confirm that a press or a key it sent was released before the interception ended');
                facts.notCovered = notCovered;
                result.blockWrites = {
                    armAfterSeconds: armAfter, armed: state.armedConfirmed,
                    complete: notCovered.length === 0,
                    notCovered,
                    bypassServiceWorker: state.bypassedAtArming,
                    interceptedWrites: blocked.filter((b) => !READ_METHODS.has(b.method) && b.answered === true).length,
                    notFailed: notFailed.map((b) => ({ method: b.method, ...hostPath(b.url), error: b.answerError ?? 'no answer before the run ended' })),
                    connectionLost: lostAt !== null,
                    autoAttach: autoAttach ?? { on: false },
                    attached: attachedLog.filter((s) => s.fetchKey !== undefined && !s.fetchError).map((s) => ({ kind: s.kind, url: s.url ? pathOnly(s.url) : null, ...(s.kind === 'service_worker' ? { ownRequests: 'not reliably stopped' } : {}) })),
                    uncovered,
                    ...(leftPage ? { leftPage: { navigated: leftPage.navigated, scriptsOff: leftPage.scriptsOff, frames: leftPage.frames, intercepted: blocked.filter((b) => b.leaving && b.answered === true).length, error: leftPage.error } } : {}),
                    ...(prepared ? { logoutGuard: { active: state.logoutGuard, intercepted: blocked.filter((b) => b.reason === 'logout' && b.answered === true).length } } : {}),
                    beforeArming: groupedVia(beforeArming),
                    escaped: groupedVia([...escaped, ...released]).map((g) => ({ ...g, startedBeforeArming: membersOf(escaped, g).filter((w) => w.sentPhase === 'armed' && w.phase !== 'armed').length })),
                    servedByServiceWorker: grouped(takenOver),
                    afterWindow: groupedVia(afterWindow),
                    websocketFrames: frames,
                    note: 'complete is false whenever notCovered is not empty: the interception did not cover it, and exit code 0 does not mean that nothing left the browser. '
                        + 'interceptedWrites counts the non-GET requests whose failing (or, for a form post, answering 204) the browser confirmed. beforeArming went out before the window was armed (page tracking and reads-by-POST, mostly): '
                        + 'it is assumed so of any request seen before arming that this run could not show to have been refused before it left (one the four signals of notSent show was never sent is in notSent, not here). '
                        + 'escaped is a non-GET request the browser sent after arming and this run did not stop — it was not paused, or it was paused and could not be failed (notFailed); a few may have been sent in the milliseconds around arming; '
                        + 'startedBeforeArming counts the ones the page started before arming that the browser sent while armed (a request that waited for its CORS preflight). '
                        + 'statuses and failures (in beforeArming, escaped and afterWindow) are what the network layer said of the requests afterwards: an answer means a request left the browser; a failure alone does not say that it did not. '
                        + 'notSent (top level) lists the non-GET requests the network layer reported that the browser refused before they left, whenever they were seen (before arming too): Chrome sends a cross-origin request that needs a CORS preflight only after the preflight succeeded, and runs the preflight before the interception sees the request. '
                        + 'A request is there ONLY when all four signals hold, each seen by this run — (1) one request with initiator "preflight" naming it, in its own session (a dedicated worker\'s: that of the frame that made the worker), (2) that preflight failed (loadingFailed without a 2xx answer, an answer outside 2xx, or failed by this run), '
                        + '(3) the request itself ended in loadingFailed with no answer and nothing reported sent, (4) no Fetch.requestPaused ever carried its network id — and why says how its preflight did not succeed (refused, answered with a status, failed, or failed by this run: a --block text matched it); they are neither paused nor sent, are not escapes, and change neither complete nor the exit code. '
                        + 'Anything else that was not paused stays what it was — escaped when it was seen while armed (a CORS error of the preflight family alone, no preflight of its own on record, a preflight answered 2xx, a preflight that never reported a failure, a redirected request), beforeArming or afterWindow when it was seen then. '
                        + 'attached lists the frames of other sites this run intercepts as it does the page, and the service workers it attached to (their own requests are not reliably stopped); '
                        + 'servedByServiceWorker lists page requests a service worker took over whose own request was intercepted there (one intercepted request explains one page request). '
                        + 'via (in beforeArming, escaped and afterWindow) says where the requests came from: page, iframe, service_worker, … — what a worker sends on its own (analytics, mostly) is told apart from what the page sent. '
                        + 'uncovered lists what it cannot intercept or could not check, with the reason (a worker that started while armed also says when it started and, if it is gone, ended; "(already gone)" in its kind means no target list could show it); '
                        + 'a worker is named when its origin is the tab\'s at any time since the run attached, a frame\'s, or of the same site as one of them (the workers of other sites are not this tab\'s); '
                        + 'websocketFrames counts the WebSocket messages sent after arming, per connection (they cannot be stopped and do not change the exit code). '
                        + 'A request that is paused when this command is killed or the connection drops may be released by Chrome. A request with a huge body — Chrome drops a paused event over 256 MiB, from about 110 MiB of text — is never reported: Chrome holds it and lets it go when the interception ends, so it shows as escaped. '
                        + 'type is the Fetch-domain resource type in blockedRaw (fetch() is XHR there) and the network layer\'s in escaped and notBlocked (fetch() is Fetch). '
                        + 'postDataMissing marks a request whose body Chrome did not hand over whole (a stream, or a file part of a multipart body: postDataPartsMissing counts them); postDataBytes is the number of bytes recorded. '
                        + 'leftPage (a --url run) says how the tab the run opened was left before it was closed: navigated is true when it was left for about:blank while the interception was still on, scriptsOff counts the places (the tab, its frames of other sites) whose scripts were switched off first, frames counts the frames of other sites that were navigated away by themselves before the page, intercepted counts the requests its pagehide / unload handlers sent as it went (leaving: true in blockedRaw), error says why it was not left (then the run is not complete). '
                        + 'The interception ends when the window has ended and the answers are in; after that the tab is not protected. Read the object back before concluding that nothing changed.'
                        + (prepared ? ' A --script run: driver (top level) is the driver\'s own account of the script; logoutGuard.intercepted counts the requests that say logout, and the navigations to a page that logs the session out, that the guard stopped from the moment the script started (reason: logout in blockedRaw); '
                            + 'the driver clicks inside this tab only and cannot stop a page\'s own script that navigates, opens a window or starts a download: this is no guarantee that nothing was written.' : ''),
                };
            }
        }
        return { result, facts };
    };
    // --url: the tab this run opened is its own, and is closed when the run ends — also when it is interrupted. A run that exits with that tab still open leaves a page alive in it with
    // the interception off: a page that retries a save it saw fail completes the write the run had blocked (measured: the retry reached the server after the process had exited).
    const ownsTab = Boolean(opts.url) && !opts['keep-tab'];
    const closeTabMs = ctx.closeTabMs ?? 1200; // (bin/dy.mjs gives all the hooks 4 s together; the end of the interception may have taken up to 2.5 s of them)
    let opening = null; // the transport's openFresh, while it is in flight
    let ownTabClosing = null; // the close that the end of the run began
    const after = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref());
    // ---- leaving the tab a --url run opened (R2 of the second review)
    // The tab is closed when the run ends, and closing a tab runs its page's pagehide and unload handlers: their beacons and keepalive fetches went out after the interception was off — measured in
    // Chrome 154 (tools/capture-e2e.mjs, url-mode-close-unload and url-mode-interrupt-unload): 3 of 3 in every run, at the normal end and, since the interrupt closes the tab, on every Ctrl-C; with plain
    // --block too. Closing the target FIRST does not help a page whose scripts are still on: the page's DevTools session is gone when the handlers send (with the scripts switched off first — leavePage step 1 —
    // closing the tab ran no handler: 0 of 3; without that switch-off, 3 of 3 sent, whichever order). A page that is LEFT for about:blank while the interception is on has those
    // requests paused like any other — recorded, failed; and, with its scripts switched off first (Emulation.setScriptExecutionDisabled), a page that asks for confirmation before it is left (a beforeunload
    // handler, after a click) does not hold the navigation, and cannot retry what failed. What the browser itself sends as a page goes — a request the page queued with fetchLater() — is not paused (measured):
    // it is seen, and listed as escaped. When the page cannot be left in time the tab is closed all the same and the run says so (not complete).
    const leaveMs = ctx.leaveMs ?? 1500; // the most leaving takes in all
    const leaveQuietMs = ctx.leaveQuietMs ?? 150; // the quiet moment after the page has gone: its handlers' requests, and what the browser sends for it, arrive within it
    /** Wait until no paused request and no non-GET request of the network layer has been reported for `ms` — at most until `capAt`. */
    const quietFor = async (ms, capAt) => {
        let until = Date.now() + ms;
        while (Date.now() < Math.min(until, capAt)) {
            await new Promise((resolve) => setTimeout(resolve, 5));
            until = Math.max(until, Math.max(lastPausedAt, lastWriteAt) + ms);
        }
    };
    // (a script run only) Page.navigate answers when the navigation STARTS. A page whose renderer is busy — the click handler of the script's last press has not returned — may not go until it can commit
    // it, and what it sends from then on is nobody's to stop once the interception is off (SW-02 of the second safety review). The browser answers without the page: asked where the tab is, it says the
    // address it is at. Measured (Chrome 154, headless): it is the EMPTY text while a navigation is under way, and about:blank some 50 ms after Page.navigate — for a quiet page and a busy one alike (8 of 8);
    // for a navigation that the busy renderer has to commit itself (the same site) it stays empty until the handler returns (6 s). So: about:blank is "left", and anything else is "not yet".
    // true: it has left (about:blank), or the tab is gone; false: it is not at about:blank after `ms`, or the browser could not say; null: the browser said nothing about this tab (a stand-in).
    const LEFT_LOOKS_MS = 300;
    const NOT_LEFT = 'the navigation was started, but the browser still lists the tab at its page: a page whose renderer is busy does not leave until it can commit';
    const NO_ANSWER = Symbol('no answer');
    const tabHasLeft = async (conn, ms) => {
        const id = tabSession.targetId;
        if (!id) return null;
        const until = Date.now() + ms;
        for (;;) {
            const answer = await Promise.race([
                conn.send('Target.getTargetInfo', { targetId: id }, { timeoutMs: 1000 }).then((r) => ({ r }), (failed) => ({ failed })),
                after(Math.max(50, Math.min(1000, until - Date.now()))).then(() => NO_ANSWER),
            ]);
            if (answer === NO_ANSWER) return false;
            // (the tab is gone: it has left; a browser that does not know the command can say nothing about the tab — as a stand-in; any other failure: not confirmed)
            if (answer.failed) {
                const why = String(answer.failed?.message ?? answer.failed);
                return /no target with given id/i.test(why) ? true : /wasn't found|method not found/i.test(why) ? null : false;
            }
            const url = answer.r?.targetInfo?.url;
            if (typeof url !== 'string') return null;
            if (url === 'about:blank') return true;
            if (Date.now() >= until) return false;
            await after(50);
        }
    };
    /**
     * Leave the tab this run opened for about:blank while the interception is still on: switch its scripts off (the tab's and its frames of other sites'), give what is on its way a quiet moment to
     * arrive and be answered, navigate each frame of another site away by its own session (deepest first), then the page, and wait for a quiet moment. Once, however many ask (the normal end, Ctrl-C, a failure — each only when the connection to the tab is alive). Resolves with what it found — also when it did not
     * manage — and null when there is nothing to leave (the tab is the operator's, or the run intercepts nothing).
     */
    const leavePage = ({ capMs = leaveMs } = {}) => {
        if (!ownsTab || !intercepting) return Promise.resolve(null);
        leaving ??= (async () => {
            // (the callers have looked at the connection — attached, not closed, not lost: the normal end, the interrupt hook and the failure path each need to for their own sake)
            const conn = liveConn;
            const info = { navigated: false, scriptsOff: { in: 0, of: 0 }, frames: { navigated: 0, of: 0 }, intercepted: 0, error: null };
            leftPage = info;
            const deadline = Date.now() + capMs;
            const room = (ms) => Math.max(Math.min(ms, deadline - Date.now()), 50);
            state.leaving = true;
            try {
                // 1. nothing the page runs from here: no prompt for leaving it, no retry of what failed
                const sessions = [tabSession, ...[...children.values()].filter((s) => s.kind === 'iframe')];
                info.scriptsOff.of = sessions.length;
                await Promise.all(sessions.map((s) => Promise.race([
                    inSession(s, 'Emulation.setScriptExecutionDisabled', { value: true }).then(() => { info.scriptsOff.in += 1; }, (err) => { info.freezeError ??= String(err?.message ?? err); }),
                    after(room(600)),
                ])));
                // 2. a request whose paused event is still on its way is answered before the page goes (a navigation cancels what is paused and not answered; the answer then fails, and the request would be called
                // released): commands are processed in the order they are sent, so an answer sent now is processed before the navigation that follows
                await quietFor(ctx.quietMs ?? 40, deadline);
                // 3. a frame of another site is a process of its own: gone with the page, what its handlers sent was released by Chrome and not even seen (measured: 3 of 3 of a cross-site frame arrived); navigated
                // away by itself first, while its own session still has the interception, it is paused like the rest. Deepest first: a frame attaches after its parent.
                const frames = [...children.values()].filter((f) => f.kind === 'iframe' && f.fetchKey !== undefined && !f.fetchError).reverse();
                info.frames = { navigated: 0, of: frames.length };
                for (const f of frames) {
                    const r = await Promise.race([
                        inSession(f, 'Page.navigate', { url: 'about:blank' }).then((x) => x ?? {}, (err) => ({ failed: String(err?.message ?? err) })),
                        after(room(500)).then(() => ({ failed: 'did not answer' })),
                    ]);
                    if (r.failed || r.errorText) info.frames.error ??= r.failed ?? r.errorText;
                    else { leftFrameIds.add(f.targetId); info.frames.navigated += 1; }
                }
                if (frames.length > 0) await quietFor(leaveQuietMs, Math.max(deadline, Date.now() + 50));
                // 4. leave
                const waitMs = room(1000);
                const nav = await Promise.race([
                    conn.send('Page.navigate', { url: 'about:blank' }).then((r) => r ?? {}, (err) => ({ failed: String(err?.message ?? err) })),
                    after(waitMs).then(() => ({ failed: `Page.navigate did not answer within ${waitMs} ms (a prompt for leaving the page may be open)` })),
                ]);
                if (nav.failed || nav.errorText) info.error = nav.failed ?? nav.errorText; else info.navigated = true;
                // 5. what the handlers send as the page goes is paused (and answered), what the browser sends for it is seen
                await quietFor(leaveQuietMs, Math.max(deadline, Date.now() + 50));
                // (a script run keeps to its clock — S2-03: settle() alone waits up to drainMs, 3 s, for an answer that never comes back, and the close of the tab was never sent in time)
                await (prepared ? Promise.race([settle(), after(Math.max(deadline - Date.now(), 50))]) : settle());
                // 6. (a script run) the navigation was started: has the page gone? — see tabHasLeft; "left" is said only when it has
                if (prepared && info.navigated && await tabHasLeft(conn, room(LEFT_LOOKS_MS)) === false) {
                    info.navigated = false;
                    info.error = NOT_LEFT;
                }
            } catch (err) {
                info.error ??= String(err?.message ?? err); // (a step that threw: said, not lost)
            }
            info.intercepted = blocked.filter((b) => b.leaving && b.answered === true).length;
            const partial = info.scriptsOff.in < info.scriptsOff.of ? ` (its scripts could be switched off in ${info.scriptsOff.in} of ${info.scriptsOff.of} places — the tab and its frames of other sites${info.freezeError ? `: ${info.freezeError}` : ''})` : '';
            const framesSaid = info.frames.of > 0 ? ` (${info.frames.navigated} of its ${info.frames.of} frame(s) of other sites were left first, each by itself${info.frames.error ? `; the others: ${info.frames.error}` : ''})` : '';
            if (info.navigated) quiet(`[LEAVING] the tab this run opened was left for about:blank while the interception was still on${partial}${framesSaid}: ${info.intercepted} request(s) its pagehide / unload handlers sent as it went were intercepted and recorded (leaving: true in blockedRaw)`);
            else quiet(`[LEAVING] the tab this run opened could NOT be left under the interception (${info.error}): it is closed next, and what its pagehide / unload handlers send as it closes is not stopped`);
            return info;
        })();
        return leaving;
    };
    // What the lines that say "the tab is closed first" add (S2-02, S2-07): sent is not done, and closing is not stopping. A renderer that is busy outlives Target.closeTarget by the browser's unload timeout (about half a
    // second; measured), with no session on it, and what it sends then is neither stopped nor seen; and with the scripts of the page switched off (leavePage step 1) a closing tab runs no pagehide / unload handler, without them
    // it does — the close-first order lets those handlers out exactly as the old order did.
    const CLOSING_IS_NOT_STOPPING = 'closing is not stopping: a page whose renderer is busy outlives the close by the browser\'s unload timeout (about half a second), and what it sends in that time is neither stopped nor seen';
    const scriptsStillOn = (info) => (info.scriptsOff.in < info.scriptsOff.of ? `; its scripts could be switched off in ${info.scriptsOff.in} of ${info.scriptsOff.of} places only, so the pagehide / unload handlers of the others run as the tab closes, and what they send is not stopped either` : '');
    /**
     * (a script run) The page could not be left (leavePage: the browser still lists the tab at its page): close the tab BEFORE the interception is ended — ending it first would leave a page that cannot be
     * left free to send what it was about to send, unseen; the tab goes, and what is paused with it is cancelled. The normal end and the failure path both do this (S2-04: a run that threw while armed on a busy
     * page narrowed and ended the interception under it, up to 2.5 s, and closed the tab only afterwards). Resolves true when the tab was closed, false when it could not be (said: it is still open, and the
     * connection to it is dropped), null when this does not apply (a tab that is not the run's own, a page that was left). A SCRIPT run only: both callers ask `prepared` first, so that a run without a script
     * is what it was (it is not closed first, and its await is not there either: F-03).
     */
    const closeStillThere = async () => {
        if (!(ownsTab && leftPage && leftPage.navigated !== true)) return null;
        quiet(`[LEAVING] the page is still there (${leftPage.error ?? 'it did not leave'}): the tab this run opened is closed BEFORE the interception is ended — ending it first would leave a page that cannot be left free to send what it was about to send, unseen — ${CLOSING_IS_NOT_STOPPING}${scriptsStillOn(leftPage)}`);
        state.closing = true;
        const closed = (await t.closeCreatedTab()) === true;
        if (!closed) quiet('[LEAVING] the tab this run opened could NOT be closed (said above): it is STILL OPEN and the connection to it is dropped — the interception ends with the connection');
        return closed;
    };
    /**
     * What the interrupt hook does about the tab the run opened: waits for it to be known if Chrome is still creating it, closes it (the transport does that over the browser's own
     * connection before it drops the page's: what is paused would be let go otherwise), or waits for the close the end of the run already began — and says what became of it. A close
     * that fails, or is not confirmed in time, says which tab is still open. Never a tab the operator opened: the transport closes only one its own openFresh made.
     */
    const closeOwnTab = async () => {
        if (!ownsTab) return;
        if (!t.tab && opening) await Promise.race([opening.catch(() => {}), after(closeTabMs)]);
        const id = t.tab?.targetId ? ` (target ${String(t.tab.targetId).slice(0, 8)})` : '';
        state.closing = true; // (the page's connection goes with the tab: that is the end of the run, not a lost connection)
        let closed;
        try { closed = await Promise.race([ownTabClosing ?? t.closeCreatedTab(), after(closeTabMs).then(() => 'late')]); } catch { closed = false; }
        if (closed === null) return; // no tab of its own was opened (yet), or it was closed before
        if (closed === 'late') quiet(`[INTERRUPTED] the tab this run opened${id} was not confirmed closed in time: it may still be open, with the interception off — close it yourself`);
        else if (closed === false) quiet(`[INTERRUPTED] the tab this run opened${id} could NOT be closed: it is STILL OPEN, with the interception off — close it yourself`);
        else quiet(`[INTERRUPTED] the tab this run opened${id} was closed`);
    };
    /**
     * Tell the driver to stop and wait until it has — at most driverStopMs — so that nothing it sends can come after the interception is off: the driver does not return before the press that
     * went down has come up, and sends nothing after the stop. Once, however many ways out ask (the normal end, an error, Ctrl-C, the finally): the first wait is the only wait.
     * Resolves true when the driver is not running any more (or never ran), false when the wait ran out — then the record says so (blockWrites.notCovered).
     */
    // (`maxMs`: how long the first ask waits — the interrupt hook keeps to its clock, see hookClock; every later ask is the same wait)
    let driverWaitedMs = driverStopMs;
    const stopDriver = (maxMs = driverStopMs) => (driverStop ??= (async () => {
        driverAbort.abort();
        if (!driverRun) return true;
        driverWaitedMs = maxMs;
        const stopped = await Promise.race([driverRun.then(() => true), after(maxMs).then(() => false)]);
        if (!stopped) driverNotStopped = true;
        return stopped;
    })());
    /** The interrupt hook's wait for the driver; a driver that does not stop in time is said, and the hook goes on (it has 4 s in all). */
    const waitForDriver = async (maxMs) => {
        if (!prepared) return;
        if (!await stopDriver(maxMs)) quiet(`[INTERRUPTED] the page driver did not stop within ${driverWaitedMs} ms: the interception is ended all the same — what the driver sends from here on is not intercepted`);
    };
    // The clock of the hook of a SCRIPT run (SW-02 of the second safety review). bin/dy.mjs gives all the hooks HOOK_MS (4 s) and then exits, and what the hook has not done by then is not done: the
    // wait for the driver (1.5 s), the page's leaving (0.7 s) and the end of the interception (2.5 s) came one after the other, and only then was the browser asked to close the tab — 4.7 s when the
    // driver and the page answer nothing (found live by that review, 3 of 6 runs: a click handler that keeps the renderer busy and a navigation that does not commit; it did not show in 7 runs here, so
    // tools/capture-e2e.mjs makes the page answer none of it from the signal on — script-interrupt-wedged), so the process exited with the tab open, the interception off and the page free to send what it
    // had been about to send. The close is the one thing that must be SENT in time, and it needs closeTabMs to be confirmed: everything before it is capped by what is left until then.
    // (A run without a script keeps the waits it had: without the driver there is 1.5 s less to spend and the close was sent at 3.2 s at the latest.)
    const hookMs = ctx.hookMs ?? HOOK_MS;
    const HOOK_SLACK_MS = 100;
    const hookClock = () => {
        const closeBy = Date.now() + hookMs - closeTabMs - HOOK_SLACK_MS;
        return { until: (ms) => Math.max(0, Math.min(ms, closeBy - Date.now())) };
    };
    // Ctrl-C (bin/dy.mjs waits for this): tell the driver to stop FIRST (the signal is switched before anything else happens: it must not outlive the interception), save what was recorded —
    // the file is otherwise written only at the end and would be lost —, wait until the driver has returned (a script run: as far as its clock allows), then answer the paused requests and end the
    // interception, then save again, then close the tab the run opened (--url). A script run whose page could not be left closes the tab BEFORE it ends the interception: the page is still there,
    // and a page that is busy and still there is free to send what it was about to send the moment nothing intercepts it — closing the tab with the interception on cancels what is paused with it.
    // Neither a file that cannot be written nor a terminal that is gone may keep the paused requests from being answered.
    const interruptHook = async () => {
        driverAbort?.abort();
        const clock = prepared ? hookClock() : null;
        let closedFirst = false;
        if (finished) {
            quiet('[INTERRUPTED] the run had finished and its file is written: nothing to save, nothing left to answer');
            await closeOwnTab(); // (the run's own end may be closing the tab at this moment: the process must not exit in the middle of that)
            lock?.release();
            return;
        }
        if (intercepting) {
            // (the file this run created, empty, when nothing is recorded yet — the tab is still being connected — is removed: it would look like a recording to whoever polls it; one that
            // existed before is left exactly as it was)
            quiet(recordingStarted ? '[INTERRUPTED] saving what was recorded, then answering the paused requests' : '[INTERRUPTED] nothing is recorded yet; answering what is paused, if anything');
            const save = (why) => {
                if (!recordingStarted) return; // nothing is recorded yet (the tab is still being connected): an existing file is not replaced by an empty result
                try {
                    captured = [...reqs.values()];
                    persist(buildResult({ interrupted: true }).result, `interrupted, ${why}`);
                } catch (err) {
                    quiet(`[SAVE_FAILED] could not write ${opts.out} (${err.message}); what was recorded is lost`);
                }
            };
            // (said only as far as it was confirmed: an answer that never came back is not "answered")
            const sayOpen = (open) => { if (open.length > 0) quiet(`[RELEASED] ${open.length} intercepted request(s) could not be confirmed failed when the run was interrupted and may have reached the platform (see blockWrites.notFailed)`); };
            save('what was recorded so far');
            if (prepared) await waitForDriver(clock.until(driverStopMs)); // (no await at all without a script: a run without one is what it was, F-03)
            if (liveConn && !liveConn.closed && lostAt === null) {
                // the tab of a --url run is left for about:blank while the interception is still on: closing it would run its pagehide / unload handlers with nothing to stop them (the hook has 4 s in all)
                const left = await leavePage({ capMs: clock ? Math.max(clock.until(Math.min(leaveMs, 700)), 150) : Math.min(leaveMs, 700) });
                if (clock && ownsTab && left && left.navigated !== true) {
                    quiet(`[INTERRUPTED] the page could not be left under the interception (${left.error ?? 'it did not leave'}): the tab this run opened is closed FIRST, with the interception still on — ending the interception first would leave a page that cannot be left free to send what it was about to send, unseen — ${CLOSING_IS_NOT_STOPPING}${scriptsStillOn(left)}`);
                    await closeOwnTab();
                    closedFirst = true;
                    await Promise.race([settle(), after(200)]); // (what was paused went with the tab: its answers fail now)
                    const open = blocked.filter((b) => b.answered !== true);
                    save(open.length === 0 ? 'after the tab was closed with the interception still on' : `${open.length} intercepted request(s) NOT confirmed answered`);
                    sayOpen(open);
                } else {
                    await Promise.race([teardown(liveConn), new Promise((resolve) => setTimeout(resolve, clock ? clock.until(2500) : 2500).unref())]);
                    const open = blocked.filter((b) => b.answered !== true);
                    save(open.length === 0 ? 'after the paused requests were answered' : `${open.length} intercepted request(s) NOT confirmed answered`);
                    sayOpen(open);
                    quiet(teardownDone ? '[INTERRUPTED] the interception is off: this tab is no longer protected'
                        : '[INTERRUPTED] the interception could not be confirmed off in time: it ends when this process exits (the connection closes) — treat this tab as unprotected');
                }
            }
            if (!recordingStarted) removeEmptyOut();
        }
        if (!closedFirst) await closeOwnTab();
        lock?.release();
    };
    const offInterrupt = intercepting || ownsTab ? (ctx.onInterrupt ?? onInterrupt)(interruptHook) : null;
    /** The [ARMED] line says what is intercepted NOW, and what is not (the classes and sizes that are measured limits of the tool). */
    const armedNote = (refusal = null) => {
        const frames = [...children.values()].filter((s) => s.kind === 'iframe' && s.fetchKey !== undefined && !s.fetchError).length;
        const also = autoAttach?.on ? ` and — attached automatically — its frames of other sites (attached now: ${frames} frame(s))` : '';
        const bypass = state.bypassedAtArming
            ? 'while armed its requests bypass service workers'
            : 'its requests could NOT be made to bypass service workers, so a service worker may answer them unseen (see [UNCOVERED])';
        // (the go-ahead is the last words of the line; with items in [UNCOVERED] it is conditional. With a --script nobody makes a change: the script does, or does not run)
        const goAhead = prepared
            ? (refusal ? 'the script will NOT run (see [SCRIPT_NOT_RUN] below): make no change in the page'
                : uncovered.some((u) => u.kind !== WEBSOCKET_KIND) ? 'the script runs anyway (--script-despite-uncovered): what the [UNCOVERED] items above send reaches the platform, whatever the script does'
                    : 'the script starts now, in this tab only: make no change in the page yourself')
            : uncovered.length > 0 ? 'make the change in the page now only if you accept that what the [UNCOVERED] items above send reaches the platform' : 'make the change in the page now';
        return `[ARMED] after ${armAfter}s, ${seconds - armAfter}s left: the non-GET requests of this tab's page, its same-site frames and its dedicated workers${also} are now intercepted and failed (a form post is answered 204); ${bypass}; the POSTs that only read fail too. `
            + `NOT stopped: a request with a huge body (from about 110 MiB of text: Chrome cannot report it, holds it and lets it go when the interception ends), what a service worker sends itself, `
            + `${autoAttach?.on ? '' : 'frames of other sites, '}shared workers, windows this tab opened, other tabs, WebSocket messages; ${goAhead}`;
    };
    // One interception per tab — also for the tab a --url run opened: it is an ordinary tab of the site, and a plain capture that picks it would arm a second interception on it (safety F4,
    // records F3). A run on a tab that exists takes the lock before it enables anything; a --url run takes it as soon as the tab has an id, which is when it attaches.
    const takeLock = () => {
        if (!intercepting || !t.tab?.targetId || lock) return;
        lock = acquireTabLock(t.tab.targetId, { dir: ctx.lockDir });
        if (lock.warning) ctx.note(`[WARN] ${lock.warning}`);
        process.once('exit', lock.release);
    };
    // What the first line says about the time before arming: nothing of --block-writes is intercepted until the [ARMED] line (only the --block texts are, from the start).
    const holdOff = blockWrites
        ? `${blocks.length > 0 ? 'only requests matching --block are intercepted now, ' : ''}NOTHING ${blocks.length > 0 ? 'else ' : ''}is intercepted yet: ${prepared
            ? `the script starts only once the interception is on (a line says so, in about ${armAfter}s) — change nothing in the page yourself`
            : `change nothing in the page until a line says "make the change in the page now" (in about ${armAfter}s)`}`
        : null;
    // ---- the script: whether it may start now, and its run
    /** Why the script must not start now (null: it may): see scriptRefusal in src/capture-script.mjs — here the run's own state is handed to it. */
    const refusalNow = () => scriptRefusal({
        aborted: driverAbort.signal.aborted, onLoginPage: Boolean(landing?.onLoginPage || (tabHref && isLoginUrl(tabHref))),
        armedConfirmed: state.armedConfirmed, lost: lostAt !== null || liveConn?.closed === true, uncovered, despite: opts['script-despite-uncovered'] === true,
    });
    const plainName = (err) => (/^[A-Za-z]{1,40}$/.test(err?.name ?? '') ? err.name : 'Error'); // (the kind of error, never its words)
    /** Run the script: the driver gets the tab, the parsed script, the window less the tail and the signal that the end of the run will switch; its lines are the terminal's [DRIVER] lines. */
    const runDriver = async () => {
        const open = uncovered.filter((u) => u.kind !== WEBSOCKET_KIND);
        // (what its STEPS do: a script whose steps only look is not one that is less in need of the interception — S2-01: the driver answers a native dialog of the page's own, whatever the steps are)
        ctx.note(`[SCRIPT] starting ${prepared.script.steps.length} step(s) (its steps ${prepared.acts ? 'act on' : 'only look at'} the page, total limit ${prepared.totalMs} ms of the ${prepared.windowMs / 1000} s left after arming) in the tab this run opened`
            + `${open.length > 0 ? `, although ${open.length} item(s) are uncovered (--script-despite-uncovered): what they send is neither stopped nor seen` : ''}: the driver works here only, never navigates, and cannot stop what the page's own scripts do `
            + '(a navigation, a window, a download: the run stops when it sees one; a request that says logout is failed by the interception); it answers a native dialog the page opens by itself, and the page then goes on with its own code, which only the interception holds back '
            + '— this is no guarantee that nothing is written: read the object back afterwards');
        // (nothing between the line above and the start: the state says "running" only once the driver is)
        state.logoutGuard = true; // from here to the end of the interception (see pauseAction)
        driverState = { phase: 'running' };
        driverRun = (async () => {
            try {
                const tab = driver.tabFromConnection(liveConn);
                return { result: await driver.runSteps({ tab, ...prepared.script, network: 'assume', signal: driverAbort.signal, log: (line) => quiet(`[DRIVER] ${oneLine(line, 400)}`), limits: { totalTimeoutMs: prepared.budgetMs } }) };
            } catch (err) { return { threw: err }; }
        })();
        const out = await driverRun;
        driverState = { phase: 'done', result: out.threw ? { ok: false, stopReason: 'driver-error', error: `the driver threw (${plainName(out.threw)})`, steps: [] } : out.result };
        const rec = driverBlock();
        quiet(`[DRIVER] ${rec.ok ? `the script ended: ok, ${rec.steps.length} step(s)`
            : `the script ended: ${rec.stopReason ?? 'not ok'}${Number.isInteger(rec.stoppedAt) ? ` at step ${rec.stoppedAt + 1} of ${prepared.script.steps.length}` : ''}${rec.error ? ` — ${rec.error}` : ''}`}`);
    };
    /** The script's part of the window: refused (and said), or run; then the rest of the window is waited out, the interception staying on for what the page sends late. */
    const driveScript = async (refusal) => {
        const startedAt = Date.now();
        if (refusal) {
            driverState = { phase: 'skipped', reason: refusal };
            ctx.note(`[SCRIPT_NOT_RUN] ${refusal}; the run goes on as a capture without a script: nothing was clicked`);
        } else await runDriver();
        await sleepFn(Math.max(0, prepared.windowMs - (Date.now() - startedAt)));
    };
    try {
        if (opts.url) {
            const pageUrl = /^https?:\/\//i.test(opts.url) ? opts.url : new URL(opts.url, site.origin).toString();
            const hazard = logoutPage(site.id, pageUrl);
            if (hazard && !opts['allow-logout-page']) {
                throw usageError(`${hazard.label} (${hazard.path}) was seen to log the ${site.label} session out when opened; not opening it`,
                    'Add --allow-logout-page to open it anyway, and expect to log in again afterwards.');
            }
            opening = t.openFresh(pageUrl, { beforeNavigate: attach });
            landing = await opening;
            ctx.note(`opened ${landing.page} in a background tab${landing.onLoginPage ? ' — it landed on a LOGIN page' : ''}; `
                + `recording ${seconds}s more${holdOff ? `; ${holdOff}` : ''}`);
        } else {
            await t.connect();
            takeLock();
            await attach(t.conn);
            if (opts.reload) await t.conn.send('Page.reload', {});
            ctx.note(`recording ${seconds}s of ${opts['all-types'] ? 'all' : 'XHR/Fetch'} requests on the ${site.label} tab`
                + `${opts.reload ? ' (reloaded)' : ''}; ${holdOff ?? 'operate the page now'}`);
        }
        const conn = t.conn;
        tabSession.targetId ??= t.tab?.targetId ?? null;
        noteTabUrl(t.state?.href);
        tabHref ??= t.state?.href ?? null;
        if (intercepting && t.state?.href) {
            // Which tab this is, so the operator can tell whether it is the one being used (the query string stays out of the terminal).
            const others = t.siblings ?? 0;
            ctx.note(`[TAB] attached to ${pathOnly(t.state.href)}${t.tab?.targetId ? ` (target ${String(t.tab.targetId).slice(0, 8)})` : ''}`
                + `${others > 0 ? `; ${others} other tab(s) of this site are NOT covered — operate only this one` : ''}`);
        }
        if (blockWrites) {
            await sleepFn(armAfter * 1000);
            state.armed = true;
            state.phase = 'arming';
            await applyTabFetch();
            state.armedConfirmed = true; // the browser said yes to the write patterns of the tab
            // the frames and service workers attached so far, and any that attach while this runs (each one also applies the phase itself)
            await Promise.all([...children.values()].map(applyFetch));
            await Promise.all([...children.values()].map(applyFetch));
            state.bypassedAtArming = tabSession.bypass === true;
            state.phase = 'armed';
            uncovered = await findUncovered(conn);
            // the warnings first: the last thing the operator reads before the window is the go-ahead, not a caveat after it
            if (uncovered.length > 0) say(uncovered, '');
            const refusal = prepared ? refusalNow() : null;
            ctx.note(armedNote(refusal));
            if (prepared) await driveScript(refusal);
            else await sleepFn((seconds - armAfter) * 1000);
        } else {
            // (a script has --block-writes — prepareScript refused one that has not —, so this is a run without --script)
            await sleepFn(seconds * 1000);
        }
        // the driver is told to stop — and waited for — before anything of the interception is taken off (it has returned by now, unless it overran its time: then this is where it is stopped)
        if (prepared) await stopDriver();

        captured = [...reqs.values()];
        if (withValues) {
            for (const r of captured) {
                const via = r.sid ? { sessionId: r.sid } : undefined;
                if (r.hasPostData && r.postData === null) {
                    try { r.postData = (await conn.send('Network.getRequestPostData', { requestId: r.requestId }, via)).postData ?? null; } catch { /* gone */ }
                }
                if (r.finished) {
                    try {
                        const b = await conn.send('Network.getResponseBody', { requestId: r.requestId }, via);
                        const text = b.base64Encoded ? `[base64 ${b.body.length} chars]` : b.body;
                        r.responseBody = text.length > MAX_BODY ? `${text.slice(0, MAX_BODY)}…[truncated ${text.length - MAX_BODY} chars]` : text;
                    } catch { /* evicted */ }
                }
            }
        }
        // A connection that closed during the window is said at once and again here; nothing can be answered or disabled over it.
        const lost = lostAt !== null || conn.closed === true;
        // what appeared during the window (a window the tab opened, a service worker that started, a WebSocket that was opened)
        // (a worker discovery saw is one item whatever it was called when: named at arming from discovery alone, it is listed by the target list later)
        const same = (a, b) => a.targetId === b.targetId && (workersSeen.has(a.targetId) || (a.kind === b.kind && a.url === b.url));
        const lateCheck = async (when) => {
            const late = (await findUncovered(conn)).filter((u) => !uncovered.some((x) => same(x, u)));
            if (late.length > 0) { uncovered.push(...late); say(late, when); }
        };
        if (blockWrites && !lost) await lateCheck(' (found by the end of the window)');
        // a --url run leaves its tab under the interception before it ends it (see leavePage); what that changed — frames that went with the page — is looked for once more
        if (!lost) await leavePage();
        if (blockWrites && !lost && leftPage) await lateCheck(' (found while the tab was left)');
        // A script run whose page could not be left closes the tab BEFORE it ends the interception, as the interrupt hook does (see interruptHook): the page is still there, and the moment nothing intercepts it a
        // page that is busy is free to send what it was about to send — measured on the unmutated flow with a navigation that does not commit: the end of the interception waits for the renderer for ever, narrowed.
        // The tab that went with the run is no lost connection (state.closing), and what could not be left says so in the record (leftPage, complete: false).
        let closedFirst = false;
        if (lost) lostAt ??= Date.now();
        else if (prepared) closedFirst = (await closeStillThere()) === true; // (no await at all without a script: a run without one is what it was, F-03)
        if (!lost && !closedFirst) await teardown(conn);
        // (the connection can close while the window is being ended too: the tab was closed, Chrome died — the verdict is taken from what is true now; the tab this run closed itself is no loss)
        const lostNow = lost || lostAt !== null || (conn.closed === true && !closedFirst);
        if (lostNow) lostAt ??= Date.now();
        const { result, facts } = buildResult();
        // The file is written BEFORE the closing lines say where the requests are (a line that says "are in <file>" must not come before the file exists).
        const savedAt = opts.out && recordsValues ? persist(result, null) : opts.out;
        finished = true;
        if (intercepting) {
            ctx.note(`${facts.answered} request(s) intercepted (confirmed failed, or a form post answered 204); the interception is now off, so what the page sends from here on is not stopped — a page may resend a request that failed: reload it or close the form now; `
                + `${savedAt ? `the requests, as Chrome handed them over, are in ${savedAt} — keep it out of any repository` : 'the requests could NOT be saved (see [SAVE_FAILED])'}`);
            if (facts.released.length > 0) {
                ctx.note(`[RELEASED] ${facts.released.length} intercepted request(s) could not be failed and may have reached the platform (see blockWrites.notFailed)`);
            }
            if (facts.escaped.length > 0) {
                // the names (method, host and path only) and where they came from: a worker's own analytics is told from a write of the page at a glance; and what the network layer said of them
                const names = groupedVia(facts.escaped);
                const said = (g) => {
                    const early = membersOf(facts.escaped, g).filter((w) => w.sentPhase === 'armed' && w.phase !== 'armed').length;
                    return `${g.statuses.length > 0 ? `; answered ${g.statuses.join('/')}` : ''}${g.failures.length > 0 ? `; failed ${g.failures.join(', ')}` : ''}${early > 0 ? `; ${early} started before arming and sent while armed` : ''}`;
                };
                ctx.note(`[ESCAPED] ${facts.escaped.length} non-GET request(s) were sent by the browser after arming / matching and NOT stopped by this run (a few may have been sent in the milliseconds around arming): assume they reached the platform (see blockWrites.escaped): `
                    + `${names.slice(0, 6).map((g) => `${g.method} ${g.host}${g.path}${g.count > 1 ? ` x${g.count}` : ''} (${g.via.join('/')}${said(g)})`).join(', ')}${names.length > 6 ? ', …' : ''}`);
            }
            if (facts.notSent.length > 0) {
                // (not an escape: the browser refused them before they left — and the run says so, by name, so that one is not taken for the other)
                const names = groupedVia(facts.notSent);
                ctx.note(`[NOT_SENT] ${facts.notSent.length} non-GET request(s) were reported by the network layer but neither paused nor sent: Chrome sends a cross-origin request that needs a CORS preflight only after the preflight succeeded, `
                    + 'and runs the preflight before the interception sees the request — the preflight of each of these failed, was refused or was failed by this run (its own, seen by this run), the request itself failed with no answer and nothing was reported sent, and nothing paused it (the four signals; see notSent), so by that order they did not leave the browser: '
                    + `${names.slice(0, 6).map((g) => `${g.method} ${g.host}${g.path}${g.count > 1 ? ` x${g.count}` : ''} (${g.via.join('/')}${g.failures.length > 0 ? `; ${g.failures.join(', ')}` : ''})`).join(', ')}${names.length > 6 ? ', …' : ''}`);
            }
            if (facts.frames.length > 0) {
                ctx.note(`[WEBSOCKET] ${facts.frames.reduce((n, w) => n + w.frames, 0)} message(s) were sent after arming over ${facts.frames.length} WebSocket connection(s); they cannot be stopped and do not change the exit code (see blockWrites.websocketFrames)`);
            }
            if (facts.left.length > facts.released.length) {
                // the names of what went out before arming (only method and path): a business write among the page's own tracking must not be lost in a count
                const before = grouped(facts.beforeArming).slice(0, 6).map((g) => `${g.method} ${g.host}${g.path}${g.count > 1 ? ` x${g.count}` : ''}`);
                ctx.note(`[NOT_BLOCKED] ${facts.left.length - facts.released.length} non-GET request(s) from this tab went out `
                    + `(${facts.beforeArming.length} ${blockWrites ? 'before arming' : 'not matching --block'}${before.length > 0 ? `: ${before.join(', ')}${grouped(facts.beforeArming).length > 6 ? ', …' : ''}` : ''}; ${facts.afterWindow.length} after the window closed; ${facts.escaped.length} escaped); many are reads or tracking; check notBlocked for a write, and read the object back`);
            }
            if (blockWrites && uncovered.length > 0) {
                ctx.note(`[UNCOVERED] over the whole run ${uncovered.length} item(s) were outside the interception or could not be checked (blockWrites.uncovered): ${[...new Set(uncovered.map((u) => u.kind))].join('; ')}`);
            }
            if (lostNow) ctx.note('[CONNECTION_LOST] the connection to the tab closed before the window ended: what happened after that is unknown (blockWrites.connectionLost)');
            if (blockWrites && facts.notCovered.length > 0) {
                ctx.note(`[NOT_COMPLETE] the interception did NOT cover: ${facts.notCovered.join('; ')} — an exit code of 0 does not mean that nothing left the browser (blockWrites.complete is false)`);
            }
        }
        if (withValues && savedAt) ctx.note(`${savedAt} holds full URLs, bodies and answers: keep it out of any repository`);
        const loginWall = landing?.onLoginPage && site.needsLogin;
        if (loginWall) ctx.note('[NOT_LOGGED_IN] the page landed on a login page; what was recorded is the login wall');
        // A page that calls a logout endpoint ends the session for every tab (seen live on fxg 2026-09-28).
        if (facts.logoutCalls.length > 0) {
            ctx.note(`[LOGOUT_CALLED] the page called ${facts.logoutCalls.join(', ')}; the session is probably gone. Stop and log in again.`);
        }
        // The guarantee did not hold when something escaped (after arming, or a request that matches a --block text was never paused), a paused request
        // could not be failed, or the connection was lost: 1, and it comes before 77 (a re-login rerun would repeat a write that already left). WebSocket
        // messages are reported but do not decide it: a page with a heartbeat would make 1 the normal result.
        const unsafe = facts.escaped.length > 0 || facts.released.length > 0 || lostNow;
        // A script that did not succeed is a failed run (1; the recording is written all the same); a driver that was stopped (aborted) is the interrupt's business — exit 130 is the process's.
        const rec = prepared && driverState.phase === 'done' ? driverBlock() : null;
        const driverFailed = rec !== null && rec.ok !== true && rec.stopReason !== 'aborted';
        let exitCode = unsafe ? 1 : loginWall || facts.logoutCalls.length > 0 ? 77 : driverFailed ? 1 : 0;
        if (opts.out && recordsValues) {
            // (the file was written above, not by the caller: a write that fails must never print the recording, and it has a copy to fall back to.) A recording that is not where it
            // was asked to be — in the copy, or nowhere — is a run that did not do what it was asked: exit 1, as for every command whose --out was not written (the write base's rule;
            // 77 and the other non-zero codes stand, and so does the copy: nothing is lost).
            if (!savedAt || (savedAt !== opts.out && exitCode === 0)) exitCode = 1;
            return { result, exitCode, outWritten: true };
        }
        return { result, exitCode };
    } catch (err) {
        // A run that fails while the interception is on answers what is paused before it lets go of the connection (Chrome releases it otherwise), then keeps what it
        // recorded (a file that says it failed); one that failed before it began leaves the file alone. The driver is stopped before any of that.
        if (prepared) await stopDriver();
        if (intercepting && liveConn && !liveConn.closed && lostAt === null && !teardownRun) {
            await Promise.race([(async () => {
                await leavePage();
                if (!(prepared && (await closeStillThere()) === true)) await teardown(liveConn); // (a script run whose page could not be left is closed first: S2-04; no await at all without a script)
            })(), new Promise((resolve) => setTimeout(resolve, 2500).unref())]).catch(() => {});
        }
        if (opts.out && recordingStarted) {
            try {
                captured = [...reqs.values()];
                const why = String(err?.message ?? err);
                persist({ ...buildResult({ failed: why }).result, failed: why }, `the run failed: ${why}`);
            } catch { /* nothing more can be done */ }
        } else removeEmptyOut();
        throw err;
    } finally {
        driverAbort?.abort(); // (whatever the way out was, nothing of the driver outlives what follows: the tab is closed, the connection dropped)
        state.closing = true;
        // the hook stays registered until the tab is closed (--url mode takes a moment): a Ctrl-C in between still saves the recording, and waits for the close
        if (ownsTab) { ownTabClosing = t.closeCreatedTab(); await ownTabClosing; } else t.close();
        offInterrupt?.();
        if (lock) { lock.release(); process.removeListener('exit', lock.release); }
    }
}
