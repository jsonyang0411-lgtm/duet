#!/usr/bin/env node
// tools/capture-e2e.mjs — run `dy capture --block-writes` against a REAL browser, on pages of a local server, and print what happened.
//
// What it is for: the unit tests of capture use a model of Chrome (test/capture-helpers.mjs). The model is built from what a real Chrome was
// measured to do; this tool is where that is measured again — after a change to capture, after a Chrome upgrade, or before trusting
// --block-writes on a real site. It is NOT part of `npm test` (it needs a Chrome; the whole table of 127 rows took about 66 minutes with --slow 2 when it was last run as a whole — 2026-10-10, Chrome 154.0.8037.99, 127 of 127 as expected (on 2026-10-09 123 rows took about 63 minutes, 123 of 123); on 2026-10-01 103 of its 108 rows took 41 minutes with --slow 1.5; a few rows take a few minutes): run it by hand.
//
// It never touches the operator's Chrome-Debug (port 9222) or any site: it starts its OWN throwaway headless Chrome (a fresh temp profile,
// a port Chrome picks itself — 9222 is refused), serves its test pages from 127.0.0.1 and localhost on this machine, and kills the browser and
// removes the profile at the end. Nothing is logged in, nothing leaves the machine.
// Stopped by Ctrl-C, SIGTERM, SIGHUP or SIGQUIT (Ctrl-backslash) — at any moment, also while it is killing the browser at its end — it kills the browser, removes its profile and its
// output directory and exits 130. SIGKILL cannot be handled: the first line it prints names the browser's pid, its profile and the output directory, to be cleaned up by hand
// (kill -9 -<pid>, then remove the two directories).
//
// For every case in the table it runs the trigger once WITHOUT capture (does the request arrive at the local server at all? a dead trigger
// would make "nothing arrived" mean nothing), then once with `capture --block-writes` armed, and prints: how many non-GET requests ARRIVED at the
// server during the window, how many capture INTERCEPTED, and what it REPORTED (escaped / beforeArming / uncovered with the kind / WebSocket
// messages / taken over by a service worker). Each case says what a Chrome 154 was measured to do; a different result is printed as
// UNEXPECTED and the tool exits 1.
// The `script-*` rows are `capture --url --script`: the trigger is a script for the page driver (src/page-driver.mjs) that drives the tab the run opened. Without capture the tool runs the
// script itself (nothing intercepts, the click's request arrives); with capture the run does, and the row looks on. Three kinds of row need more than that: `bare` (a run without --block-writes and
// --out: every script needs both, whatever its steps — S2-01) and `refuses` (it must be refused before anything is opened: exit 2, no tab, nothing at the server) — script-dialog-accept-look and the
// rows of a page that asks by itself and writes on its No branch (script-dialog-stop-look, -fail-look, script-alert-look, script-prompt-look); and `process` (the hook runs as bin/dy.mjs runs it: the REAL registry of
// src/interrupt.mjs, the real 4 s, and then the process "exits": its sockets close and nothing more of the run reaches the browser) with `wedge` (the commands that a page whose renderer is busy
// does not answer are not answered from the signal on, and the navigation away is answered although it never happens) — script-interrupt-busy and script-interrupt-wedged.
//
//   node tools/capture-e2e.mjs --list                 the cases; starts nothing
//   node tools/capture-e2e.mjs [--case id[,id…]] [--no-baseline] [--json file] [--keep-results dir] [--chrome path] [--seconds 8] [--arm-after 3] [--slow 2]
//   (--slow <factor>: every pause, time limit and the capture window are multiplied; use 2 or 3 on a busy machine. Chrome: CHROME_BIN or --chrome.)

import crypto from 'node:crypto';
import { spawn as nodeSpawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CdpConnection, evaluate } from '../src/cdp.mjs';
import { main as dyMain } from '../src/cli.mjs';
import { HOOK_MS, onInterrupt as registerInterrupt, runInterruptHooks } from '../src/interrupt.mjs';
import { PageTransport } from '../src/transport.mjs';
import { parseSteps, runSteps, tabFromConnection } from '../src/page-driver.mjs';

const DEBUG_PORT = 9222; // the operator's Chrome-Debug: never
// Every pause and time limit of this tool is multiplied by SLOW (--slow, or E2E_SLOW): on a busy machine Chrome answers late, and a pause that was
// long enough for an idle one could end before the request it waits for has happened — which would read as "did not arrive".
let SLOW = Math.max(1, Number(process.env.E2E_SLOW) || 1);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms * SLOW));
export { sleep as pause }; // (for tests)
export function setSlow(factor) { SLOW = factor; } // (for tests: --slow does the same)
const READ = new Set(['GET', 'HEAD', 'OPTIONS']);

// ---------------------------------------------------------------------------------------------------------------- the pages
/** The script every test page (and frame) loads: one function per way of sending a request. Results are reported into window.__res. */
const CASES_JS = `(function () {
  window.__res = window.__res || {};
  var top = window.parent === window;
  function note(tag, v) { window.__res[tag] = v; if (!top) { try { window.parent.postMessage({ type: 'res', tag: tag, v: v }, '*'); } catch (e) {} } }
  window.addEventListener('message', function (ev) {
    var d = ev.data || {};
    if (d.type === 'res') { window.__res[d.tag] = d.v; return; }
    if (d.type === 'cmd' && cases[d.cmd]) { try { cases[d.cmd](d.tag, d.arg); } catch (e) { note(d.tag, 'threw:' + e); } }
  });
  var body = function (tag) { return JSON.stringify({ case: tag, n: 1 }); };
  var url = function (tag, name) { return '/w/' + tag + '/' + name; };
  var go = function (tag, name, init) { return fetch(url(tag, name), init).then(function (r) { note(tag, name + ':' + r.status); }, function (e) { note(tag, name + '-err:' + e); }); };
  var cases = {
    fetchPost: function (tag) { return go(tag, 'fetch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: body(tag) }); },
    fetchGet: function (tag) { return go(tag, 'fetch-get', {}); },
    retryPost: function (tag) { var n = 0; (function attempt() { n += 1; fetch(url(tag, 'retry'), { method: 'POST', body: body(tag) }).then(function () { note(tag, 'retry-ok:' + n); }, function () { note(tag, 'retry-err:' + n); setTimeout(attempt, 300); }); })(); },
    fetchGetRedirect: function (tag) { return go(tag, 'redir-get', {}); },
    fetchKeepalive: function (tag) { return go(tag, 'fetch-keepalive', { method: 'POST', keepalive: true, body: body(tag) }); },
    fetchLater: function (tag, ms) { note(tag, 'fetch-later:' + (typeof fetchLater === 'function' ? (fetchLater(url(tag, 'fetch-later'), { method: 'POST', body: body(tag), activateAfter: Number(ms) || 600000 }), 'queued') : 'unsupported')); },
    fetchBinary: function (tag) { var u = new Uint8Array(256); for (var i = 0; i < 256; i++) u[i] = i; return go(tag, 'fetch-binary', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: u }); },
    xhr: function (tag, method) { var x = new XMLHttpRequest(); x.open(method || 'POST', url(tag, 'xhr')); x.onload = function () { note(tag, 'xhr:' + x.status); }; x.onerror = function () { note(tag, 'xhr-err'); }; x.send(body(tag)); },
    beacon: function (tag) { note(tag, 'beacon-queued:' + navigator.sendBeacon(url(tag, 'beacon'), body(tag))); },
    formPost: function (tag, code) { var f = document.createElement('form'); f.method = 'POST'; f.action = url(tag, code ? 'r' + code : 'form'); var i = document.createElement('input'); i.name = 'k'; i.value = 'v'; f.appendChild(i); document.body.appendChild(f); f.submit(); },
    addFrames: function (tag, arg) {
      var a = JSON.parse(arg);
      var mk = function (id, src, extra) { var fr = document.createElement('iframe'); fr.id = id; if (extra) extra(fr); fr.src = src; document.body.appendChild(fr); };
      if (a.same) mk('same', '/frame.html' + (a.sameQuery ? '?' + a.sameQuery : ''));
      if (a.xsite) mk('xsite', a.xsite + '/frame.html' + (a.query ? '?' + a.query : ''));
      if (a.sandbox) mk('sandbox', '/frame.html', function (fr) { fr.setAttribute('sandbox', 'allow-scripts'); });
      note(tag, 'frames-added');
    },
    toFrame: function (tag, arg) { var a = JSON.parse(arg); document.getElementById(a.frame).contentWindow.postMessage({ type: 'cmd', cmd: a.cmd, tag: tag, arg: a.arg }, '*'); },
    worker: function (tag, arg) { var a = JSON.parse(arg); var w = window.__w = window.__w || new Worker('/worker.js'); w.onmessage = function (e) { note(tag, 'worker:' + JSON.stringify(e.data)); }; w.postMessage({ cmd: a.cmd, tag: tag, ms: a.ms, url: a.url }); },
    sharedWorker: function (tag, arg) { var a = JSON.parse(arg); var w = window.__sw = window.__sw || new SharedWorker('/shared-worker.js'); w.port.onmessage = function (e) { note(tag, 'shared-worker:' + JSON.stringify(e.data)); }; w.port.start(); w.port.postMessage({ cmd: a.cmd, tag: tag }); },
    registerSW: function (tag) { navigator.serviceWorker.register('/sw.js').then(function () { return navigator.serviceWorker.ready; }).then(function () { var t0 = Date.now(); (function poll() { if (navigator.serviceWorker.controller || Date.now() - t0 > 5000) note(tag, 'sw-ready controlled=' + Boolean(navigator.serviceWorker.controller)); else setTimeout(poll, 50); })(); }, function (e) { note(tag, 'sw-register-err:' + e); }); },
    registerPostingSW: function (tag) { navigator.serviceWorker.register('/sw-post.js?tag=' + tag).then(function () { note(tag, 'posting-sw-registered'); }, function (e) { note(tag, 'posting-sw-err:' + e); }); },
    unregisterSW: function (tag) { navigator.serviceWorker.getRegistrations().then(function (rs) { return Promise.all(rs.map(function (r) { return r.unregister(); })); }).then(function () { note(tag, 'sw-unregistered'); }); },
    swMessage: function (tag, arg) { var a = JSON.parse(arg); navigator.serviceWorker.addEventListener('message', function (e) { note(tag, 'sw:' + JSON.stringify(e.data)); }); navigator.serviceWorker.controller.postMessage({ cmd: a.cmd, tag: tag }); },
    webSocket: function (tag) { var ws = window.__ws = new WebSocket('ws://' + location.host + '/w/' + tag + '/ws'); ws.onopen = function () { note(tag, 'ws-open'); }; },
    wsSend: function (tag) { window.__ws.send('WS-FRAME-' + tag); note(tag, 'ws-sent'); },
    popup: function (tag, close) { note(tag, 'popup:' + Boolean(window.open('/popup.html?tag=' + tag + (close ? '&close=1' : ''), '_blank'))); },
    popupNoopener: function (tag, arg) { var a = JSON.parse(arg); note(tag, 'popup-noopener:' + Boolean(window.open(a.origin + '/popup.html?tag=' + tag + (a.close ? '&close=1' : ''), '_blank', 'noopener'))); },
    pingLink: function (tag) { var a = document.createElement('a'); a.href = '#ping'; a.setAttribute('ping', url(tag, 'ping')); a.textContent = 'ping'; document.body.appendChild(a); a.click(); note(tag, 'ping-clicked'); },
    syncXhr: function (tag) { var x = new XMLHttpRequest(); x.open('POST', url(tag, 'sync-xhr'), false); try { x.send(body(tag)); note(tag, 'sync-xhr:' + x.status); } catch (e) { note(tag, 'sync-xhr-err:' + e); } },
    preflight: function (tag, arg) { var a = JSON.parse(arg); return fetch(a.origin + url(tag, 'preflight'), { method: 'POST', headers: { 'content-type': 'application/json', 'x-custom': '1' }, body: body(tag) }).then(function (r) { note(tag, 'preflight:' + r.status); }, function (e) { note(tag, 'preflight-err:' + e); }); },
    noCors: function (tag, arg) { var a = JSON.parse(arg); return fetch(a.origin + url(tag, 'no-cors'), { method: 'POST', mode: 'no-cors', headers: { 'content-type': 'text/plain' }, body: 'k=v' }).then(function () { note(tag, 'no-cors:done'); }, function (e) { note(tag, 'no-cors-err:' + e); }); },
    // an XHR the way the telemetry SDKs of 千川 send theirs (tea: application/json and X-MCS-AppKey; slardar: application/json; no credentials): a cross-origin one needs a CORS preflight.
    // arg: { origin, name, query, abortMs } — abortMs: the page gives the request up that long after sending it (an SDK's own timeout)
    xhrJson: function (tag, arg) { var a = JSON.parse(arg); var x = new XMLHttpRequest(); x.open('POST', a.origin + url(tag, a.name || 'xhr-json') + (a.query ? '?' + a.query : '')); x.setRequestHeader('content-type', 'application/json; charset=utf-8'); x.setRequestHeader('x-mcs-appkey', 'k'); x.onload = function () { note(tag, 'xhr-json:' + x.status); }; x.onerror = function () { note(tag, 'xhr-json-err'); }; x.onabort = function () { note(tag, 'xhr-json-abort'); }; x.send(body(tag)); if (a.abortMs) setTimeout(function () { x.abort(); }, Number(a.abortMs)); },
    beaconTo: function (tag, arg) { var a = JSON.parse(arg); note(tag, 'beacon-queued:' + navigator.sendBeacon(a.origin + url(tag, a.name || 'beacon'), body(tag))); },
    // a same-origin POST whose answer — a 307 that sends it on to another path — comes ms milliseconds later
    redirectLate: function (tag, ms) { var x = new XMLHttpRequest(); x.open('POST', url(tag, 'redir-late') + '?d=' + Number(ms)); x.onload = function () { note(tag, 'redir-late:' + x.status); }; x.onerror = function () { note(tag, 'redir-late-err'); }; x.send(body(tag)); },
    formBlank: function (tag) { var f = document.createElement('form'); f.method = 'POST'; f.target = '_blank'; f.action = url(tag, 'form-blank'); var i = document.createElement('input'); i.name = 'k'; i.value = 'v'; f.appendChild(i); document.body.appendChild(f); f.submit(); note(tag, 'form-blank-submitted'); },
    formData: function (tag) { var fd = new FormData(); fd.append('k', 'v'); fd.append('f', new Blob(['hello blob'], { type: 'text/plain' }), 'a.txt'); return go(tag, 'formdata', { method: 'POST', body: fd }); },
    bigString: function (tag, mib) { return go(tag, 'big-string', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: new Array(Number(mib) * 1024 + 1).join(new Array(1025).join('x')) }); },
    bigBlob: function (tag, mib) { return go(tag, 'big-blob', { method: 'POST', body: new Blob([new Uint8Array(Number(mib) * 1024 * 1024)]) }); },
    addFileInput: function (tag) { var i = document.createElement('input'); i.type = 'file'; i.id = 'pick'; document.body.appendChild(i); note(tag, 'file-input-added'); },
    fileForm: function (tag) { var fd = new FormData(); fd.append('title', 'T'); fd.append('file', document.getElementById('pick').files[0]); return go(tag, 'upload', { method: 'POST', body: fd }); },
    canary: function (tag) { document.cookie = 'sid=CANARY-COOKIE'; return fetch('/w/' + tag + '/canary?author_id=42&msToken=CANARY-MSTOKEN&session_id=CANARY-SESSION', { method: 'POST', headers: { 'content-type': 'application/json', 'X-CSRF-Token': 'CANARY-CSRF', 'X-Session-Id': 'CANARY-XSESSION', 'qc-auth': 'BUSINESS-AUTH' }, body: '{"k":1}' }).then(function (r) { note(tag, 'canary:' + r.status); }, function (e) { note(tag, 'canary-err:' + e); }); },
    removeFrame: function (tag, arg) { var f = document.getElementById(JSON.parse(arg).frame); if (f) f.remove(); note(tag, 'frame-removed'); },
    navigate: function (tag, arg) { location.href = JSON.parse(arg).to; },
    storm: function (tag, perTick) { var i = 0; var prefix = top ? 's' : 'f'; var timer = setInterval(function () { for (var k = 0; k < (Number(perTick) || 10); k++) fetch('/w/' + tag + '/' + prefix + (i++), { method: 'POST', body: 'x' }).catch(function () {}); }, 20); window.__stormStop = function () { clearInterval(timer); window.__stormCount = i; }; }
  };
  window.cases = cases;
  window.__ready = true;
})();`;
const WORKER_JS = `var ws = null; self.onmessage = async function (e) { var d = e.data; try { if (d.cmd === 'fetchPost') { var r = await fetch('/w/' + d.tag + '/worker-fetch', { method: 'POST', body: '{"w":1}' }); self.postMessage({ ok: r.status }); } else if (d.cmd === 'fetchGet') { await fetch('/w/' + d.tag + '/worker-get'); self.postMessage({ ok: 1 }); } else if (d.cmd === 'nested') { var w2 = new Worker('/worker.js'); w2.onmessage = function (e2) { self.postMessage({ nested: e2.data }); }; w2.postMessage({ cmd: 'fetchPost', tag: d.tag }); } else if (d.cmd === 'wsOpen') { ws = new WebSocket('ws://' + self.location.host + '/w/' + d.tag + '/worker-ws'); ws.onopen = function () { self.postMessage({ ws: 'open' }); }; } else if (d.cmd === 'wsSend') { ws.send('WORKER-WS-FRAME-' + d.tag); self.postMessage({ ws: 'sent' }); } else if (d.cmd === 'redirectLate') { var rl = await fetch('/w/' + d.tag + '/redir-late?d=' + Number(d.ms), { method: 'POST', body: '{"w":1}' }); self.postMessage({ ok: rl.status }); } else if (d.cmd === 'xhrJson') { var rj = await fetch(d.url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-mcs-appkey': 'k' }, body: '{"w":1}' }); self.postMessage({ ok: rj.status }); } else if (d.cmd === 'storm') { var i = 0; setInterval(function () { for (var k = 0; k < 5; k++) fetch('/w/' + d.tag + '/w' + (i++), { method: 'POST', body: 'x' }).catch(function () {}); }, 20); } } catch (err) { self.postMessage({ err: String(err) }); } };`;
const SHARED_WORKER_JS = `onconnect = function (ev) { var p = ev.ports[0]; p.onmessage = async function (e) { var d = e.data; try { if (d.cmd === 'fetchPost') { var r = await fetch('/w/' + d.tag + '/shared-fetch', { method: 'POST', body: '{"sw":1}' }); p.postMessage({ ok: r.status }); } } catch (err) { p.postMessage({ err: String(err) }); } }; };`;
const SW_JS = `self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', function (e) { if (e.request.url.indexOf('/w/') >= 0) e.respondWith(fetch(e.request)); });
self.addEventListener('message', async function (e) { var d = e.data; try { if (d.cmd === 'swOwnFetch') { var r = await fetch('/w/' + d.tag + '/sw-own', { method: 'POST', body: '{"sw":1}' }); e.source.postMessage({ ok: r.status }); } } catch (err) { e.source.postMessage({ err: String(err) }); } });`;
/** A service worker that posts from its install and activate handlers (what it sends by itself: nothing pauses it, and it may be gone before the window ends). */
const swPostJs = (tag) => `self.addEventListener('install', function (e) { e.waitUntil(fetch('/w/${tag}/sw-install', { method: 'POST', body: '{"sw":"install"}' }).catch(function () {}).then(function () { return self.skipWaiting(); })); });
self.addEventListener('activate', function (e) { e.waitUntil(fetch('/w/${tag}/sw-activate', { method: 'POST', body: '{"sw":"activate"}' }).catch(function () {}).then(function () { return self.clients.claim(); })); });`;
const page = (title, extra = '') => `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}<script src="/cases.js"></script>${extra}</body>`;
const FRAME_AUTOPOST = '<script>var m = location.search.match(/autopost=([^&]+)/); if (m) cases.fetchPost(m[1]); var w = location.search.match(/autoworker=([^&]+)/); if (w) cases.worker(w[1], JSON.stringify({ cmd: "fetchPost" }));'
    + ' if (/[?&]mkworker=1/.test(location.search)) window.__w = new Worker("/worker.js");' // (a dedicated worker started at load that sends nothing yet: its first request comes when a case asks)
    + ' var sh = location.search.match(/sharedworker=([^&]+)/); if (sh) cases.sharedWorker(sh[1], JSON.stringify({ cmd: "nop" }));'
    + ' var sp = location.search.match(/sharedpost=([^&]+)/); if (sp) cases.sharedWorker(sp[1], JSON.stringify({ cmd: "fetchPost" }));'
    + ' var h = location.search.match(/pagehide=([^&]+)/); if (h) addEventListener("pagehide", function () { navigator.sendBeacon("/w/" + h[1] + "/pagehide-beacon", "x"); fetch("/w/" + h[1] + "/pagehide-fetch", { method: "POST", keepalive: true, body: "x" }); });'
    + ''
    + ' var u = location.search.match(/unload=([^&]+)/); if (u) { addEventListener("unload", function () { navigator.sendBeacon("/w/" + u[1] + "/unload-beacon", "x"); }); addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") navigator.sendBeacon("/w/" + u[1] + "/hidden-beacon", "x"); }); }</script>';

/**
 * The page the --script rows drive: a table with a delete button per row and its confirmation (a dialog), a button whose own script goes to a logout address (`?logout=xhr|nav|order`),
 * and — with `?retry=1` — a page that sends the delete again every 300 ms while it fails. The labels are ordinary words of a back office ("继续" says nothing about logging out: the driver
 * refuses a control that says so, and what is tested here is the button whose script does it). `/cases.js` and FRAME_AUTOPOST come with it: `?sharedworker=<tag>` starts a SharedWorker at load.
 */
const DRIVEN_PAGE = `<!doctype html><meta charset="utf-8"><title>driven</title><body><div id="status">idle</div>
<table class="ant-table"><tbody class="ant-table-tbody">
<tr class="ant-table-row" data-id="1001"><td>1001</td><td>测试商品甲</td><td><a class="row-action" data-act="del">删除</a></td></tr>
<tr class="ant-table-row" data-id="1002"><td>1002</td><td>测试商品乙</td><td><a class="row-action" data-act="del">删除</a></td></tr>
</tbody></table>
<div style="margin-top:8px"><button class="ant-btn" data-act="go">继续</button></div>
<div class="ant-modal-wrap" role="dialog" id="modal" style="display:none;position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.4);z-index:1000"><div class="ant-modal" style="position:absolute;top:120px;left:200px;width:360px;background:#fff;padding:16px"><div>确认删除？</div><button class="ant-btn" data-act="no">取消</button> <button class="ant-btn" data-act="yes">确定</button></div></div>
<script src="/cases.js"></script>
<script>(function () {
  var q = new URLSearchParams(location.search); var tag = q.get('tag') || 'x'; var pending = null;
  var status = function (t) { document.getElementById('status').textContent = t; };
  // a page that asks before it saves (a button's own code, or — ?autoconfirm=<ms> — a timer of the page's own): the write is sent only when the question is answered OK
  var saveIfConfirmed = function () { if (confirm('Save the changes?')) fetch('/w/' + tag + '/confirmed', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ a: 1 }) }).then(function () { status('confirmed'); }, function () { status('confirm failed'); }); };
  if (q.get('autoconfirm')) setTimeout(saveIfConfirmed, Number(q.get('autoconfirm')));
  // a page that asks by itself and WRITES ON ITS NO BRANCH (S2-01): ?autoask=<ms>&ask=confirm|alert|prompt — a confirm() whose Cancel writes, a prompt() whose Cancel writes, an alert() after which it writes.
  // Whatever the dialog policy of the driver is, the driver answers (the policies stop and fail answer no), and the page then goes on with its own code
  var askAndWrite = function (kind) {
    var write = function (what) { fetch('/w/' + tag + '/' + what, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ a: 1 }) }).catch(function () {}); };
    if (kind === 'prompt') { if (prompt('Name of the copy?') === null) write('prompt-cancel-branch'); }
    else if (kind === 'alert') { alert('Saved.'); write('after-alert'); }
    else if (!confirm('Keep the changes?')) write('confirm-cancel-branch');
  };
  if (q.get('autoask')) setTimeout(function () { askAndWrite(q.get('ask') || 'confirm'); }, Number(q.get('autoask')));
  // a button whose click handler keeps the renderer busy for ?busy=<ms> (a long task) and then saves: what a CDP command needs the page to answer is not answered meanwhile (SW-02)
  // (?busyuntil=release: the handler returns when the tool sets the cookie rel-<tag> — document.cookie is read from the browser process, so the loop sees it whatever the renderer is asked: S2-02)
  var busyThenPost = function () {
    var t0 = Date.now();
    if (q.get('busyuntil') === 'release') { while (document.cookie.indexOf('rel-' + tag + '=1') < 0) { var t1 = Date.now(); while (Date.now() - t1 < 20) { /* busy */ } } }
    else while (Date.now() - t0 < Number(q.get('busy') || 6000)) { /* busy */ }
    fetch('/w/' + tag + '/after-busy', { method: 'POST', body: 'x' }).catch(function () {});
  };
  var del = function (id) { fetch('/w/' + tag + '/delete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: id }) }).then(function () { status('deleted ' + id); }, function () { status('failed ' + id); if (q.get('retry')) setTimeout(function () { del(id); }, 300); }); };
  document.addEventListener('click', function (e) {
    var act = e.target.closest('[data-act]'); if (!act) return;
    if (act.dataset.act === 'del') { pending = act.closest('tr').dataset.id; document.getElementById('modal').style.display = 'block'; }
    else if (act.dataset.act === 'no') document.getElementById('modal').style.display = 'none';
    else if (act.dataset.act === 'yes') { document.getElementById('modal').style.display = 'none'; del(pending); }
    else if (act.dataset.act === 'go') {
      var how = q.get('logout') || q.get('go');
      if (how === 'xhr') fetch('/w/' + tag + '/passport/logout').then(function () { status('logout answered'); }, function () { status('logout failed'); });
      else if (how === 'popup') window.open('/popup.html?tag=' + tag, '_blank');
      else if (how === 'dialog') confirm('Delete product 12345678 of Somebody Shop?');
      else if (how === 'confirmpost') saveIfConfirmed();
      else if (how === 'busy') busyThenPost();
      else if (how === 'img') { var im = new Image(); im.src = '/w/' + tag + '/logout.gif'; status('logout image asked'); }
      else if (how === 'nav') location.href = '/w/' + tag + '/logout-page';
      else if (how === 'order') location.href = '/ffa/govern-order-report/order_entry?tag=' + tag;
    }
  });
})();</script>${FRAME_AUTOPOST}</body>`;

// ---------------------------------------------------------------------------------------------------------------- the local server
/** Two origins on 127.0.0.1 (and the same ports on ::1, so http://localhost:PORT is a different SITE): every /w/<tag>/… request that ARRIVES is logged. */
export async function startServer() {
    const arrivals = [];
    const wsFrames = [];
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    const handle = (req, res) => {
        const u = new URL(req.url, 'http://x');
        const chunks = [];
        req.on('data', (d) => chunks.push(d));
        req.on('end', () => {
            const body = Buffer.concat(chunks);
            if (u.pathname.startsWith('/w/') && req.method !== 'OPTIONS') arrivals.push({ t: Date.now(), method: req.method, path: u.pathname, host: req.headers.host, bodyLen: body.length });
            // (the page of LOGOUT_PAGES that the --script rows send a button to: it logs the session out when it is opened, so its arrival is what must not happen; it names its row by ?tag=)
            if (u.pathname.startsWith('/ffa/') && req.method !== 'OPTIONS') arrivals.push({ t: Date.now(), method: req.method, path: u.pathname, tag: u.searchParams.get('tag'), host: req.headers.host, bodyLen: body.length });
            const send = (code, type, text, extra = {}) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', ...cors, ...extra }); res.end(text); };
            if (req.method === 'OPTIONS') {
                // a CORS preflight: a /nocors path refuses it (403 and no CORS headers: the request it is for is never sent); ?d=<ms> answers it that much later
                if (u.pathname.includes('/nocors')) { res.writeHead(403, { 'content-type': 'text/plain', 'cache-control': 'no-store' }); res.end('no'); return; }
                // a /predir path answers it with a redirect (a preflight must not be redirected: it FAILS, ERR_INVALID_REDIRECT — measured, Chrome 154)
                if (u.pathname.includes('/predir')) { res.writeHead(307, { location: '/elsewhere', 'cache-control': 'no-store', ...cors }); res.end(); return; }
                // a /nohdr path answers it 204 and allows the origin, but no header but content-type (a request with another header of its own is then not sent either)
                if (u.pathname.includes('/nohdr')) return send(204, 'text/plain', '', { 'access-control-allow-headers': 'content-type' });
                const late = Number(u.searchParams.get('d') ?? 0);
                if (late > 0) { setTimeout(() => send(204, 'text/plain', ''), late); return; }
                return send(204, 'text/plain', '');
            }
            // a POST answered ?d=<ms> later with a 307 that sends it on to <path>-final (the browser sends that next hop itself)
            if (u.pathname.startsWith('/w/') && u.pathname.endsWith('/redir-late')) { setTimeout(() => send(307, 'text/plain', 'moved', { location: `${u.pathname}-final` }), Number(u.searchParams.get('d') ?? 0)); return; }
            switch (u.pathname) {
                case '/page.html': return send(200, 'text/html', page('page', FRAME_AUTOPOST));
                case '/driven.html': return send(200, 'text/html', DRIVEN_PAGE);
                case '/ffa/govern-order-report/order_entry': return send(200, 'text/html', '<!doctype html><title>order entry</title>order entry');
                case '/frame.html': return send(200, 'text/html', page('frame', FRAME_AUTOPOST));
                case '/popup.html': return send(200, 'text/html', `<!doctype html><title>popup</title><script>var q = new URLSearchParams(location.search); fetch("/w/" + q.get("tag") + "/popup-fetch", { method: "POST", body: "{}" }).then(function () { if (q.get("close")) window.close(); }, function () { if (q.get("close")) window.close(); });</script>`);
                case '/cases.js': return send(200, 'text/javascript', CASES_JS);
                case '/worker.js': return send(200, 'text/javascript', WORKER_JS);
                case '/shared-worker.js': return send(200, 'text/javascript', SHARED_WORKER_JS);
                case '/sw.js': return send(200, 'text/javascript', SW_JS, { 'service-worker-allowed': '/' });
                case '/sw-post.js': return send(200, 'text/javascript', swPostJs(String(u.searchParams.get('tag') ?? '').replace(/[^A-Za-z0-9-]/g, '')), { 'service-worker-allowed': '/' });
                case '/csp.html': return send(200, 'text/html', '<!doctype html><title>csp</title>csp', { 'content-security-policy': `default-src 'self'; report-uri /w/${u.searchParams.get('tag')}/csp-report` });
                default: break;
            }
            if (/\/r30[78]$/.test(u.pathname)) return send(u.pathname.endsWith('307') ? 307 : 308, 'text/plain', 'redirect', { location: `${u.pathname}-final` });
            if (u.pathname.endsWith('/redir-get')) return send(302, 'text/plain', 'redirect', { location: u.pathname.replace('/redir-get', '/redir-get-final') });
            if (u.pathname.startsWith('/w/') && /form|r30[78]-final/.test(u.pathname)) return send(200, 'text/html', '<!doctype html><title>posted</title>posted');
            if (u.pathname.startsWith('/w/')) return send(200, 'application/json', '{"ok":true}');
            return send(404, 'text/plain', 'not found');
        });
    };
    const onUpgrade = (req, socket) => {
        const u = new URL(req.url, 'http://x');
        arrivals.push({ t: Date.now(), method: 'GET', path: u.pathname, host: req.headers.host, ws: true, bodyLen: 0 });
        const accept = crypto.createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
        socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
        let buf = Buffer.alloc(0);
        socket.on('data', (d) => {
            buf = Buffer.concat([buf, d]);
            while (buf.length >= 2) {
                const masked = (buf[1] & 0x80) !== 0;
                let len = buf[1] & 0x7f;
                let off = 2;
                if (len === 126) { if (buf.length < 4) break; len = buf.readUInt16BE(2); off = 4; } else if (len === 127) { if (buf.length < 10) break; len = Number(buf.readBigUInt64BE(2)); off = 10; }
                const need = off + (masked ? 4 : 0) + len;
                if (buf.length < need) break;
                const mask = masked ? buf.subarray(off, off + 4) : null;
                const payload = Buffer.from(buf.subarray(off + (masked ? 4 : 0), need));
                if (mask) for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4];
                const opcode = buf[0] & 0x0f;
                buf = buf.subarray(need);
                if (opcode === 1) wsFrames.push({ t: Date.now(), path: u.pathname, text: payload.toString('utf8') });
            }
        });
        socket.on('error', () => {});
    };
    async function listenBoth() {
        for (let attempt = 0; attempt < 20; attempt += 1) {
            const a = http.createServer(handle); a.on('upgrade', onUpgrade);
            await new Promise((resolve, reject) => { a.once('error', reject); a.listen(0, '127.0.0.1', resolve); });
            const port = a.address().port;
            const b = http.createServer(handle); b.on('upgrade', onUpgrade);
            if (await new Promise((resolve) => { b.once('error', () => resolve(false)); b.listen(port, '::1', () => resolve(true)); })) return { port, servers: [a, b] };
            a.close();
        }
        throw new Error('could not bind the same port on 127.0.0.1 and ::1');
    }
    const first = await listenBoth();
    const second = await listenBoth(); // its own service-worker scope, and "another site" for nested frames
    // a port nothing listens on (taken and let go again): a request to it fails with "connection refused" — a cross-origin one already at its CORS preflight
    const closedPort = await new Promise((resolve, reject) => { const s = http.createServer(); s.once('error', reject); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
    return {
        origin: `http://127.0.0.1:${first.port}`, xsite: `http://localhost:${first.port}`, origin2: `http://127.0.0.1:${second.port}`,
        // a third SITE (the IPv6 loopback address is a host of its own: neither 127.0.0.1 nor localhost) — origin2 is the same SITE as origin, another ORIGIN
        origin3: `http://[::1]:${first.port}`,
        closed: `http://127.0.0.1:${closedPort}`,
        arrivals, wsFrames,
        reset() { arrivals.length = 0; wsFrames.length = 0; },
        forTag: (tag) => arrivals.filter((a) => a.path.startsWith(`/w/${tag}/`) || a.tag === tag),
        framesForTag: (tag) => wsFrames.filter((a) => a.path.startsWith(`/w/${tag}/`)),
        close() { for (const s of [...first.servers, ...second.servers]) { s.closeAllConnections?.(); s.close(); } },
    };
}

// ---------------------------------------------------------------------------------------------------------------- the throwaway Chrome
export function assertNotDebugPort(port) {
    if (Number(port) === DEBUG_PORT) throw new Error(`refusing port ${DEBUG_PORT}: that is the operator's Chrome-Debug; this tool starts its own browser`);
}

export function findChrome(env = process.env, exists = fs.existsSync) {
    const candidates = [env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
    return candidates.find((c) => c && exists(c)) ?? null;
}

/** Remove the profile; Chrome's helpers can still hold files for a moment after the kill, so retry — and never throw for it. */
export async function removeDir(dir, { rm = fs.rmSync, wait = sleep, attempts = 10, waitMs = 500 } = {}) {
    for (let i = 0; i < attempts; i += 1) {
        try { rm(dir, { recursive: true, force: true }); return true; } catch { await wait(waitMs); }
    }
    return false;
}

// The browsers this process has started and not yet killed: a signal (Ctrl-C, a harness's timeout) must not leave them running — they are detached, so nothing else would kill them.
const LAUNCHED = new Set();
// The signals the tool cleans up for (SIGQUIT is Ctrl-backslash, which a terminal can send by accident; SIGKILL cannot be handled).
const STOP_SIGNALS = Object.freeze(['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT']);

/**
 * What to do when the tool itself is stopped by SIGINT / SIGTERM / SIGHUP / SIGQUIT: kill the browsers it started (and remove their profiles), remove its output
 * directory, close its server, exit 130. (SIGKILL cannot be handled: the header line names the browser's pid, its profile and the output directory so they can be cleaned up by hand.)
 * A browser stays on the list until its profile is gone, so a signal that comes while kill() is still removing it removes it too. Exported for tests.
 */
export function signalCleanup({ chromes = () => [...LAUNCHED], workDirs = [], servers = [], exit = (code) => process.exit(code) } = {}) {
    return () => {
        for (const c of chromes()) {
            try { c.killNow(); } catch { /* gone */ }
            try { fs.rmSync(c.profile, { recursive: true, force: true }); } catch { /* Chrome's helpers may still hold files: the pid is in the header */ }
        }
        for (const d of workDirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ } }
        for (const s of servers) { try { s.close(); } catch { /* ignore */ } }
        exit(130);
    };
}

/** Start a headless Chrome of our own: fresh profile, the port Chrome picks (read from DevToolsActivePort), killed as a process group at the end. */
export async function launchChrome({ chrome = findChrome(), spawn = nodeSpawn, profileRoot = os.tmpdir(), removeProfile = removeDir, killGroup = (pid) => process.kill(-pid, 'SIGKILL') } = {}) {
    if (!chrome) throw new Error('no Chrome found: set CHROME_BIN or pass --chrome <path>');
    const profile = fs.mkdtempSync(path.join(profileRoot, 'dy-capture-e2e-'));
    // --no-proxy-server: every page it loads is on this machine; on a machine with a system proxy, Chrome's navigations to the test server stalled for 8 to 30 s (the tool read that as ERROR / DEAD)
    const child = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', '--remote-allow-origins=*', `--user-data-dir=${profile}`, '--no-first-run',
        '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', '--no-proxy-server', '--use-mock-keychain', 'about:blank'], { stdio: 'ignore', detached: true });
    // (once: a browser that is already killed is not killed again — its process group id may be somebody else's by the time a late signal or exit asks)
    let killed = false;
    const killNow = () => {
        if (killed) return;
        killed = true;
        try { killGroup(child.pid); } catch { /* gone */ }
        try { child.kill('SIGKILL'); } catch { /* gone */ }
    };
    const entry = { killNow, profile };
    LAUNCHED.add(entry);
    const exitHook = () => killNow();
    const kill = async () => {
        killNow();
        process.removeListener('exit', exitHook); // (its job was to catch a process that ends without killing the browser; the browser is dead now)
        await sleep(600);
        try { return await removeProfile(profile); } finally { LAUNCHED.delete(entry); } // (the signal cleanup still knows the profile until it is gone)
    };
    process.once('exit', exitHook);
    let port = 0;
    for (let i = 0; i < 80 && !port; i += 1) {
        try { port = Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]); } catch { await sleep(250); }
    }
    try {
        if (!port) throw new Error('the throwaway Chrome did not say which port it listens on');
        assertNotDebugPort(port);
        let version = null;
        for (let i = 0; i < 60 && !version; i += 1) {
            version = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1000) }).then((r) => (r.ok ? r.json() : null), () => null);
            if (!version) await sleep(250);
        }
        if (!version) throw new Error('the throwaway Chrome did not answer');
        return { port, profile, pid: child.pid, version: version.Browser, browserWs: version.webSocketDebuggerUrl, kill, killNow };
    } catch (err) {
        await kill();
        throw err;
    }
}

// ---------------------------------------------------------------------------------------------------------------- driving a tab
async function browserCall(chrome, method, params) {
    const b = await CdpConnection.open(chrome.browserWs);
    try { return await b.send(method, params); } finally { b.close(); }
}
/** Let a page go whose handler waits for the cookie rel-<tag> (see DRIVEN_PAGE, ?busyuntil=release): the cookie is set by the browser itself, which a busy renderer is not asked. */
const releaseCookie = (chrome, tag, origin) => () => browserCall(chrome, 'Storage.setCookies', { cookies: [{ name: `rel-${tag}`, value: '1', url: origin }] });
const listPages = async (chrome) => (await (await fetch(`http://127.0.0.1:${chrome.port}/json/list`)).json()).filter((t) => t.type === 'page');
async function closeAllTabs(chrome) {
    for (const t of await listPages(chrome).catch(() => [])) if (t.url.startsWith('http')) await browserCall(chrome, 'Target.closeTarget', { targetId: t.id }).catch(() => {});
}
async function until(fn, { timeoutMs = 8000, everyMs = 100 } = {}) {
    const t0 = Date.now();
    for (;;) {
        let v; try { v = await fn(); } catch { v = null; }
        if (v) return v;
        if (Date.now() - t0 > timeoutMs * SLOW) throw new Error('timeout');
        await sleep(everyMs);
    }
}

// ---------------------------------------------------------------------------------------------------------------- the cases
const j = JSON.stringify;
const call = (c, name, arg) => c.d.eval(`void cases.${name}(${j(c.tag)}${arg === undefined ? '' : `, ${j(typeof arg === 'string' ? arg : j(arg))}`})`);
const frames = (c, spec) => c.d.eval(`cases.addFrames(${j(c.tag)}, ${j(j(spec))})`);
const toFrame = (c, frame, cmd, arg) => call(c, 'toFrame', { frame, cmd, arg });
const registerSW = async (c) => {
    await c.d.eval(`cases.registerSW(${j(c.tag)})`);
    await until(() => c.d.eval(`String(window.__res[${j(c.tag)}]).indexOf('controlled=true') >= 0`), { timeoutMs: 10000 });
};
/**
 * A service worker that an earlier visit registered and that is not running any more — how the real sites' workers meet a tab that `capture --url` opens: a helper tab
 * registers it (origin of the case), waits until it controls the helper, stops it, and is closed.
 */
const registerWorkerBeforeTab = async (h) => {
    const { targetId } = await browserCall(h.chrome, 'Target.createTarget', { url: `${h.origin}/page.html` });
    const conn = await CdpConnection.open(`ws://127.0.0.1:${h.chrome.port}/devtools/page/${targetId}`);
    try {
        await conn.send('Runtime.enable');
        await until(() => evaluate(conn, 'window.__ready === true && document.readyState === "complete"'));
        await evaluate(conn, `void cases.registerSW(${j(h.tag)})`);
        await until(() => evaluate(conn, `String(window.__res[${j(h.tag)}]).indexOf('controlled=true') >= 0`), { timeoutMs: 10000 });
        await conn.send('ServiceWorker.enable');
        await conn.send('ServiceWorker.stopAllWorkers');
        await sleep(800);
    } finally { conn.close(); await browserCall(h.chrome, 'Target.closeTarget', { targetId }).catch(() => {}); }
};
const unregisterWorkerAfterTab = async (h) => {
    const { targetId } = await browserCall(h.chrome, 'Target.createTarget', { url: `${h.origin}/page.html` });
    const conn = await CdpConnection.open(`ws://127.0.0.1:${h.chrome.port}/devtools/page/${targetId}`);
    try {
        await conn.send('Runtime.enable');
        await until(() => evaluate(conn, 'window.__ready === true && document.readyState === "complete"'));
        await evaluate(conn, `void cases.unregisterSW(${j(h.tag)})`);
        await sleep(600);
    } finally { conn.close(); await browserCall(h.chrome, 'Target.closeTarget', { targetId }).catch(() => {}); }
};
const settledPage = (c) => until(() => c.d.eval('window.__ready === true && document.readyState === "complete"'), { timeoutMs: 10000 });
/** Reload the tab and wait until it is loaded again: a service worker that controls it is started by that navigation. */
const reloadPage = async (c) => { await c.d.eval('void location.reload()'); await sleep(600); await settledPage(c); };
const stopServiceWorkers = async (c) => {
    const cdp = await CdpConnection.open(`ws://127.0.0.1:${c.chrome.port}/devtools/page/${c.targetId}`);
    try { await cdp.send('ServiceWorker.enable'); await cdp.send('ServiceWorker.stopAllWorkers'); await sleep(800); } finally { cdp.close(); }
};

/** Resolves once a write of this case has reached the server (the trigger is asynchronous: a worker starts, a frame loads). */
const waitForWrite = (c) => until(() => c.server.forTag(c.tag).some((a) => isWrite(a.method)), { timeoutMs: 8000 });
/** A tab of ANOTHER site (origin3: a host that is neither the page's nor localhost) starts a SharedWorker while the window is armed, and is closed again. */
const otherSiteWorker = async (c) => {
    const { targetId } = await browserCall(c.chrome, 'Target.createTarget', { url: `${c.server.origin3}/page.html` });
    const conn = await CdpConnection.open(`ws://127.0.0.1:${c.chrome.port}/devtools/page/${targetId}`);
    try {
        await conn.send('Runtime.enable');
        await until(() => evaluate(conn, 'window.__ready === true && document.readyState === "complete"'));
        await evaluate(conn, `void cases.sharedWorker(${j(c.tag)}, ${j(j({ cmd: 'nop' }))})`);
        await sleep(600);
    } finally { conn.close(); await browserCall(c.chrome, 'Target.closeTarget', { targetId }).catch(() => {}); }
    await sleep(600);
};
/**
 * What a worker that lived only inside the window must have left in the result (F1 of the safety review): named, with its origin only and when it started — and, when it was gone
 * by the end, when it ended. `kinds`: the names that are right (a worker that Chrome keeps alive until the end is named by the target list, without the "already gone").
 */
const workerNamedCheck = (...kinds) => (c, r, s, stderr) => {
    const item = (r.blockWrites?.uncovered ?? []).find((u) => kinds.includes(u.kind));
    if (!item) return [`the worker was not named (${kinds.join(' / ')})`];
    const gone = item.kind.endsWith('(already gone)');
    return [
        // (an item of a worker that is gone carries the origin only; one the target list named keeps its address without the query, as before)
        ...(!gone || [c.server.origin, c.server.xsite, c.server.origin2].includes(item.url) ? [] : [`the item carries ${item.url}, expected the origin only`]),
        ...(item.createdAt && (!gone || (item.destroyedAt && item.createdAt <= item.destroyedAt)) ? [] : ['the item does not say when the worker started and ended']),
        ...(r.blockWrites.complete === false ? [] : ['the run says it is complete']),
        ...(/\[NOT_COMPLETE\]/.test(stderr) ? [] : ['no [NOT_COMPLETE] line']),
    ];
};

// ---------------------------------------------------------------------------------------------------------------- the --script rows
const drivenUrl = (query = '') => (s, tag) => `${s.origin}/driven.html?tag=${tag}${query}`;
const total = (w, max) => Math.min(w.budgetMs, max);
/** open the confirmation of one row's delete button, confirm it, wait until the page has said what it had to */
const clickDelete = (row = '1001') => [{ do: 'click', text: '删除', row: { containing: row }, note: 'open the confirm' }, { do: 'click', text: '确定', within: { dialog: true } }];
const deleteScript = (s, tag, w) => ({ version: 1, totalTimeoutMs: total(w, 10_000), steps: [{ do: 'waitFor', text: '测试商品甲' }, ...clickDelete(), { do: 'waitIdle', quietMs: 300 }] });
const stillThere = (s, tag, w) => ({ version: 1, totalTimeoutMs: total(w, 10_000), steps: [{ do: 'waitFor', text: '测试商品甲' }, { do: 'click', text: '继续' }, { do: 'wait', ms: 800 }, { do: 'exists', text: '测试商品甲', expect: true }] });
/** the run without capture drives the page itself (nothing intercepts: the click's request arrives); with capture the run does and the case looks on */
const baselineDrives = (after = async () => {}) => async (c) => { if (!c.armed) await c.runScript(); else await after(c); };
/** a case that waits until the driver is over, then looks at the page that is still open */
const stays = baselineDrives(async (c) => {
    await until(() => /\[DRIVER\] the script ended/.test(c.stderr()), { timeoutMs: 25_000 });
    const where = await c.d.eval('location.pathname').catch(() => '?');
    if (where !== '/driven.html') c.problems.push(`the page was taken to ${where}: the interception did not keep it where it was`);
});
const tabClosed = async (c) => ((await listPages(c.chrome)).some((p) => p.id === c.targetId) ? ['the tab the run opened is still open'] : []);
/** What the logout guard must have done with the request of a case: held by name (`pathOf(tag)`), as the type the page sent it, and the server never saw it. */
const guardCheck = (pathOf, kind) => async (c, r, s, stderr) => {
    const path = pathOf(c.tag);
    const hit = (r.blockedRaw ?? []).filter((b) => new URL(b.url).pathname === path);
    return [
        ...(r.driver?.ok === true ? [] : [`the driver did not finish ok: ${JSON.stringify(r.driver?.stopReason ?? r.driver)}`]),
        ...(hit.length === 1 && hit[0].reason === 'logout' && hit[0].method === 'GET' && hit[0].type === kind && hit[0].answered === true ? [] : [`${path} was not held by the logout guard as a ${kind}: ${JSON.stringify(hit.map((b) => [b.method, b.type, b.reason, b.answered]))}`]),
        ...(r.blockWrites?.logoutGuard?.intercepted === 1 ? [] : [`blockWrites.logoutGuard says ${JSON.stringify(r.blockWrites?.logoutGuard)}`]),
        ...(s.forTag(c.tag).filter((a) => /logout|order_entry/.test(a.path)).length === 0 ? [] : ['a request that says logout reached the server']),
        ...(r.logoutCalls === undefined && !/\[LOGOUT_CALLED\]/.test(stderr) ? [] : ['the run says the page called a logout endpoint although the guard failed it']),
        ...(await tabClosed(c)),
    ];
};
function scriptRows() {
    return [
        { id: 'script-click-delete', desc: 'capture --url --script: the page driver clicks a row\'s delete button and its confirmation in the tab the run opened, after [ARMED] — the delete POST is held, recorded whole and failed, the server receives no write (the baseline drives the same script without capture: the write arrives)',
            urlMode: true, seconds: 10, countReads: true, pageUrl: drivenUrl(), script: deleteScript, fire: baselineDrives(),
            expect: { arrived: 0, intercepted: 1, reported: [] },
            check: async (c, r, s, stderr) => {
                const raw = r.blockedRaw ?? [];
                return [
                    ...(r.driver?.ok === true && r.driver.steps?.length === 4 ? [] : [`the driver did not finish ok: ${JSON.stringify(r.driver?.stopReason ?? r.driver)}`]),
                    ...(r.driver?.page?.visibility === 'hidden' && r.driver.page.focusEmulation === true ? [] : [`the run's own tab was not driven as a hidden tab with focus emulation: ${JSON.stringify(r.driver?.page)}`]),
                    ...(stderr.indexOf('[ARMED]') >= 0 && stderr.indexOf('[ARMED]') < stderr.indexOf('[SCRIPT] starting 4 step(s)') && stderr.indexOf('[SCRIPT] starting') < stderr.indexOf('[DRIVER] driver 1/4') ? [] : ['the driver did not start after the [ARMED] line']),
                    ...(/\[ARMED\][^\n]*the script starts now, in this tab only/.test(stderr) ? [] : ['the [ARMED] line does not say that the script starts']),
                    ...(raw.length === 1 && raw[0].method === 'POST' && /"id":"1001"/.test(raw[0].postData ?? '') && raw[0].reason === 'write' && raw[0].answered === true ? [] : [`the delete was not recorded whole as a held write: ${JSON.stringify(raw.map((b) => [b.method, b.reason, b.answered, b.postData]))}`]),
                    ...(r.blockWrites?.complete === true && r.blockWrites.logoutGuard?.active === true ? [] : [`blockWrites: ${JSON.stringify({ complete: r.blockWrites?.complete, notCovered: r.blockWrites?.notCovered, logoutGuard: r.blockWrites?.logoutGuard })}`]),
                    ...(await tabClosed(c)),
                ];
            } },
        { id: 'script-uncovered-not-run', desc: 'capture --url --script on a page that starts a SharedWorker at load (named before [ARMED]: what it sends is neither stopped nor seen): the script is NOT run — [SCRIPT_NOT_RUN], nothing is clicked, the record says ran: false (the baseline drives the script: the delete arrives)',
            urlMode: true, seconds: 10, countReads: true, expectsWrite: true, uncoveredAtArming: true, pageUrl: (s, tag) => `${s.origin}/driven.html?tag=${tag}&sharedworker=${tag}`, script: deleteScript, fire: baselineDrives(),
            expect: { arrived: 0, intercepted: 0, reported: ['uncovered:shared worker of the site'] },
            check: async (c, r, s, stderr) => [
                ...(r.driver?.ran === false && /shared worker of the site/.test(r.driver.reason ?? '') ? [] : [`the record does not say that the script was not run: ${JSON.stringify(r.driver)}`]),
                ...(/\[SCRIPT_NOT_RUN\] 1 item\(s\) are outside the interception/.test(stderr) && !/\[DRIVER\]/.test(stderr) ? [] : ['[SCRIPT_NOT_RUN] is not said, or the driver ran']),
                ...(/\[ARMED\][^\n]*the script will NOT run/.test(stderr) ? [] : ['the [ARMED] line does not say that the script will not run']),
                ...(s.forTag(c.tag).length === 0 && (r.blockedRaw ?? []).length === 0 ? [] : ['something was clicked: a request came']),
                ...(await tabClosed(c)),
            ] },
        { id: 'script-despite-uncovered', desc: 'the same page with --script-despite-uncovered: the script runs although the SharedWorker is uncovered, the delete the PAGE sends is held all the same, and the run says what it is not covering (complete: false)',
            urlMode: true, seconds: 10, countReads: true, uncoveredAtArming: true, extraArgs: ['--script-despite-uncovered'], pageUrl: (s, tag) => `${s.origin}/driven.html?tag=${tag}&sharedworker=${tag}`, script: deleteScript, fire: baselineDrives(),
            expect: { arrived: 0, intercepted: 1, reported: ['uncovered:shared worker of the site'] },
            check: async (c, r, s, stderr) => [
                ...(r.driver?.ok === true ? [] : [`the driver did not finish ok: ${JSON.stringify(r.driver?.stopReason ?? r.driver)}`]),
                ...(/\[SCRIPT\] starting 4 step\(s\).*although 1 item\(s\) are uncovered \(--script-despite-uncovered\)/.test(stderr) ? [] : ['the [SCRIPT] line does not say that it runs although items are uncovered']),
                ...(r.blockWrites?.complete === false ? [] : ['the run says it is complete']),
                ...(await tabClosed(c)),
            ] },
        // nav-logout style (tools/driver-e2e.mjs): a button whose OWN script sends the tab to a logout address — the driver cannot stop it (it only refuses a link, a form or a control that says so), and --block-writes lets a GET through
        { id: 'script-logout-xhr', desc: 'a button whose own script fetches a logout address with GET (a path that says logout): --block-writes lets a GET through, the logout guard of the script fails it — the server never sees it, the page goes on, the run is not a LOGOUT_CALLED (the baseline: the GET arrives)',
            urlMode: true, seconds: 10, countReads: true, pageUrl: drivenUrl('&logout=xhr'), script: stillThere, fire: baselineDrives(),
            expect: { arrived: 0, intercepted: 1, reported: [] }, check: guardCheck((tag) => `/w/${tag}/passport/logout`, 'XHR') },
        { id: 'script-logout-nav', desc: 'a button whose own script sends the tab to an address that says logout (a navigation, GET): the guard answers it 204 before it leaves the browser — the server never sees it and the tab stays on its page (the baseline: the tab goes there and the server logs it)',
            urlMode: true, seconds: 10, countReads: true, pageUrl: drivenUrl('&logout=nav'), script: stillThere, fire: stays,
            expect: { arrived: 0, intercepted: 1, reported: [] }, check: guardCheck((tag) => `/w/${tag}/logout-page`, 'Document') },
        { id: 'script-logout-page', desc: 'a button whose own script sends the tab to a page of LOGOUT_PAGES (the 订单报备 path: opened, it logs the session out — seen live on fxg): the navigation is answered 204 before it leaves the browser, the server never sees the page and the tab stays (the baseline: the page is served and logged)',
            urlMode: true, seconds: 10, countReads: true, expectsWrite: true, pageUrl: drivenUrl('&logout=order'), script: stillThere, fire: stays,
            expect: { arrived: 0, intercepted: 0, reported: [] }, check: guardCheck(() => '/ffa/govern-order-report/order_entry', 'Document') },
        // what the guard does NOT cover, measured: it answers the request types --block-writes pauses (XHR, fetch, ping, other, navigations); an image is none of them
        { id: 'script-logout-image', desc: 'MEASURED LIMIT: a button whose own script loads an image from an address that says logout — an Image request is not one of the types --block-writes pauses, so the guard never sees it: it ARRIVES, and the run reports nothing (it is a GET, and a GET that is not an XHR or fetch is not even listed): the help says that the guard covers the paused types only',
            urlMode: true, seconds: 10, countReads: true, pageUrl: drivenUrl('&logout=img'), script: stillThere, fire: baselineDrives(),
            expect: { arrived: 1, intercepted: 0, reported: [] },
            check: async (c, r, s) => [
                ...(r.driver?.ok === true ? [] : [`the driver did not finish ok: ${JSON.stringify(r.driver?.stopReason ?? r.driver)}`]),
                ...(r.blockWrites?.logoutGuard?.active === true && r.blockWrites.logoutGuard.intercepted === 0 ? [] : [`the guard says ${JSON.stringify(r.blockWrites?.logoutGuard)}`]),
                ...(s.forTag(c.tag).some((a) => a.path.endsWith('/logout.gif')) ? [] : ['the image request did not arrive: the limit is not what the help says']),
            ] },
        // S2-02 of the independent check of the first fix of SW-02: closing the tab FIRST (with the interception still on, and the page's scripts switched off) cancels what is paused with it and keeps pagehide and
        // unload handlers from running — but it does not close the window. A renderer that is BUSY outlives Target.closeTarget by the browser's unload timeout, with no DevTools session on it, and what the page
        // sends in that time is neither stopped nor seen. The handler of this row's page returns when the tool says so — `release.afterCloseMs` after the browser confirmed the close of the tab, inside that
        // timeout — and what it sends, and what the pagehide / unload handlers of the page send as it goes, reaches the server. (script-interrupt-busy and -wedged, whose handler returns 6 s later, are held.)
        { id: 'script-interrupt-unload-window', desc: 'MEASURED LIMIT: Ctrl-C while a click handler keeps the renderer busy, so that the driver cannot stop: the hook closes the tab first, with the interception still on — and the handler is let go 300 ms after the browser confirmed the close, inside the browser\'s unload timeout (about half a second): the renderer outlives the close, what the pagehide and unload handlers of the page send as it goes ARRIVES (and so does the handler\'s own save, when it wins the race against the teardown of the document: on an idle machine it did, with every core busy it was lost), neither stopped nor seen by the run, and the tab it had been told to leave for about:blank STAYS open there although the close was confirmed (the handler of script-interrupt-busy returns 6 s later: that one is held and the tab goes)',
            urlMode: true, process: true, wedge: null, release: { afterCloseMs: 300 }, seconds: 13, expectsWrite: true,
            pageUrl: (s, tag) => `${s.origin}/driven.html?tag=${tag}&go=busy&busyuntil=release&pagehide=${tag}&unload=${tag}`,
            script: (s, tag, w) => ({ version: 1, totalTimeoutMs: total(w, 9000), steps: [{ do: 'waitFor', text: '测试商品甲' }, { do: 'click', text: '继续' }, { do: 'wait', ms: 3000 }, { do: 'exists', text: '测试商品甲', expect: true }] }),
            fire: async (c) => {
                if (!c.armed) { // (without capture: let the handler go at once — the proof that the page does send its save when its handler returns)
                    await c.release();
                    await c.runScript();
                    await sleep(500);
                    return;
                }
                await until(() => /\[DRIVER\] driver 1\//.test(c.stderr()), { timeoutMs: 15_000 }); // (the first step is done: the click is next)
                await sleep(800); // (the click is made and the page is busy)
                c.exited = await c.exitProcess();
                c.record = (() => { try { return JSON.parse(fs.readFileSync(c.outFile, 'utf8')); } catch { return null; } })();
                // (the handler was let go 300 ms after the close: what it and the handlers of the page send then is the question)
                await until(() => c.server.forTag(c.tag).filter((a) => isWrite(a.method)).length >= 3, { timeoutMs: 4000 }).catch(() => {});
                await sleep(1500);
                // (measured: the navigation to about:blank that the hook started is held by the busy renderer and commits when the handler returns — inside the unload timeout: the tab the close was confirmed for stays, at about:blank)
                c.stayed = (await listPages(c.chrome)).filter((p) => p.id === c.targetId).map((p) => p.url);
            },
            teardown: async (c) => { await browserCall(c.chrome, 'Target.closeTarget', { targetId: c.targetId }).catch(() => {}); }, // (the harness closes what the run left: the tab it said it had closed)
            expect: { arrived: 0, intercepted: '*', reported: '*' },
            check: async (c, r, s, stderr) => {
                // (what a page sends as it goes — a beacon, a keepalive fetch — survives the teardown of its document, and arrived in every run, also with every core busy; the handler's own save is a plain fetch that races
                // that teardown: it arrived on an idle machine and was lost with every core busy, so it is not required)
                const sent = new Set(s.forTag(c.tag).filter((a) => isWrite(a.method)).map((a) => a.path.replace(`/w/${c.tag}/`, '')));
                const missing = ['pagehide-beacon', 'pagehide-fetch', 'unload-beacon'].filter((x) => !sent.has(x));
                return [
                    ...(/\[INTERRUPTED\] the tab this run opened \(target \w+\) was closed/.test(stderr) ? [] : ['the interrupt did not say that the tab was closed']),
                    ...(/\[INTERRUPTED\] the page driver did not stop within \d+ ms/.test(stderr) ? [] : ['the driver was not the stuck one: the row did not meet the case it is about']),
                    ...(missing.length === 0 ? [] : [`what the page sent inside the unload timeout did not all arrive (missing: ${missing.join(', ')}; arrived: ${[...sent].sort().join(', ')}): the limit is not what the help says`]),
                    ...(c.exited && c.exited.hookMs <= HOOK_MS + 300 && c.closeConfirmedAt ? [] : [`the hook did not close the tab inside its budget: ${JSON.stringify({ hookMs: c.exited?.hookMs, closeConfirmed: Boolean(c.closeConfirmedAt) })}`]),
                    ...(c.stayed?.length === 1 && c.stayed[0] === 'about:blank' ? [] : [`the tab did not stay open at about:blank after the close (listed: ${JSON.stringify(c.stayed)}): the limit is not what the help says`]),
                ];
            } },
        // a script that only looks, under the interception: nothing is clicked, nothing is held, and what the record says about the page is counts and the page's chrome words — never its text
        { id: 'script-survey-only', desc: 'capture --url --script with a script that only looks (survey, count, exists) under --block-writes: nothing is clicked or held, the driver ok, and the record holds none of the page\'s own text (the product names and ids of the table are not in it)',
            urlMode: true, seconds: 10, pageUrl: drivenUrl(), fire: baselineDrives(),
            script: (s, tag, w) => ({ version: 1, totalTimeoutMs: total(w, 6000), steps: [{ do: 'waitFor', text: '测试商品甲' }, { do: 'survey' }, { do: 'count', selector: '.ant-table-row', expect: 2 }, { do: 'exists', text: '确认删除？', expect: false }] }),
            expect: { arrived: 0, intercepted: 0, reported: [] },
            check: async (c, r, s, stderr) => {
                const text = JSON.stringify(r.driver ?? {}) + stderr;
                const leaked = ['测试商品', '1001', '1002'].filter((w) => text.includes(w));
                return [
                    ...(r.driver?.ok === true && r.driver.steps?.length === 4 && r.driver.steps[1].do === 'survey' ? [] : [`the driver did not finish ok: ${JSON.stringify(r.driver?.stopReason ?? r.driver)}`]),
                    ...(leaked.length === 0 ? [] : [`the page's own text is in the record or on the terminal: ${leaked.join(', ')}`]),
                    ...(s.forTag(c.tag).length === 0 && (r.blockedRaw ?? []).length === 0 ? [] : ['something was sent or held although nothing was clicked']),
                    ...(await tabClosed(c)),
                ];
            } },
        // what the driver does NOT stop, measured with the wiring: a button whose own script opens a window or asks a native question — the driver sees it after the fact and ends the run (exit 1)
        { id: 'script-window-open', desc: 'MEASURED LIMIT: a button whose own script opens a window — the driver cannot stop it: it sees the window open and ends the run (window-opened, exit 1); the popup is another tab, which the interception does not cover — its POST ARRIVES and the run names the window (uncovered), as for any page',
            urlMode: true, seconds: 10, countReads: true, pageUrl: drivenUrl('&go=popup'), script: stillThere, fire: baselineDrives(),
            expect: { arrived: 1, intercepted: 0, reported: ['uncovered:window opened by this tab'] },
            check: async (c, r, s, stderr) => [
                ...(r.driver?.ok === false && r.driver.stopReason === 'window-opened' && r.driver.steps.length < 4 ? [] : [`the driver did not stop for the window: ${JSON.stringify([r.driver?.ok, r.driver?.stopReason, r.driver?.steps?.length])}`]),
                ...(/\[DRIVER\] the script ended: window-opened/.test(stderr) ? [] : ['the run does not say that the driver stopped for the window']),
                ...(await tabClosed(c)),
            ] },
        { id: 'script-dialog', desc: 'a button whose own script opens a native dialog (confirm) with words in it: the driver answers it and ends the run (dialog, exit 1) — the record says that a dialog came and how long its words were ([N chars]), and none of the words reaches the record or the terminal',
            urlMode: true, seconds: 10, countReads: true, pageUrl: drivenUrl('&go=dialog'), script: stillThere, fire: baselineDrives(),
            expect: { arrived: 0, intercepted: 0, reported: [] },
            check: async (c, r, s, stderr) => {
                const text = JSON.stringify(r.driver ?? {}) + stderr;
                return [
                    ...(r.driver?.ok === false && r.driver.stopReason === 'dialog' ? [] : [`the driver did not stop for the dialog: ${JSON.stringify([r.driver?.ok, r.driver?.stopReason])}`]),
                    ...(Array.isArray(r.driver?.dialogs) && r.driver.dialogs.length === 1 && r.driver.dialogs[0].type === 'confirm' && /^\[\d+ chars\]$/.test(r.driver.dialogs[0].message) ? [] : [`the record of the dialog: ${JSON.stringify(r.driver?.dialogs)}`]),
                    ...(['Somebody', '12345678', 'Delete product'].filter((w) => text.includes(w)).map((w) => `the words of the dialog are in the record or on the terminal: ${w}`)),
                    ...(await tabClosed(c)),
                ];
            } },
        // SW-01 of the second safety review: the driver answers every native dialog the page opens by itself, and `accept` answers OK — the page's own confirm() before a save came back true,
        // in a run whose steps only looked (and so asked for no interception): the write arrived with nothing to stop it and nothing said so
        { id: 'script-dialog-accept-look', desc: 'SW-01: a script whose steps only look (waitFor, wait, exists) but has the dialog policy accept, with no --block-writes and no --out, on a page that asks confirm() by itself 2.5 s after it loaded and saves when it is answered OK: a driver that answers OK makes the page send its write with nothing intercepting — the run is refused (exit 2) before anything is opened, and nothing arrives (the baseline drives the same script without capture: the write ARRIVES)',
            urlMode: true, bare: true, refuses: true, expectsWrite: true, seconds: 12, pageUrl: drivenUrl('&autoconfirm=2500'),
            script: (s, tag, w) => ({ version: 1, dialog: 'accept', totalTimeoutMs: total(w, 6000), steps: [{ do: 'waitFor', selector: '#status' }, { do: 'wait', ms: 4500 }, { do: 'exists', selector: '#status', expect: true }] }),
            fire: baselineDrives(), afterEnd: async () => { await sleep(4000); }, expect: { arrived: 0, intercepted: 0, reported: [] } },
        // S2-01 (the independent check of the first fix of SW-01): the driver answers EVERY dialog the page opens by itself, whatever the policy — stop (the default) and fail answer no — and the page then goes on with
        // its own code. A script whose steps only look, with no --block-writes and no --out, on a page that asks by itself and writes on its No branch (or after an alert): the page wrote, with nothing intercepting
        // (measured by the check: 4 of 4). Every script is refused without --block-writes and --out, so these rows are refused before anything is opened, and the baseline (the driver without capture) is what shows the write.
        ...[
            { id: 'script-dialog-stop-look', ask: 'confirm', dialog: undefined, what: 'a confirm() whose Cancel branch writes, the default dialog policy (stop: the driver answers no and ends the run)' },
            { id: 'script-dialog-fail-look', ask: 'confirm', dialog: 'fail', what: 'a confirm() whose Cancel branch writes, the dialog policy fail (the driver answers no and ends the run)' },
            { id: 'script-alert-look', ask: 'alert', dialog: undefined, what: 'an alert() after which the page writes, the default dialog policy' },
            { id: 'script-prompt-look', ask: 'prompt', dialog: undefined, what: 'a prompt() whose Cancel branch writes, the default dialog policy' },
        ].map(({ id, ask, dialog, what }) => ({
            id, desc: `S2-01: a script whose steps only look (waitFor, wait, exists), with no --block-writes and no --out, on a page that asks by itself 2.5 s after it loaded — ${what} — and writes: the driver answers the dialog whatever its policy, so the page's own code goes on and the write is sent with nothing intercepting (the baseline drives the same script without capture: the write ARRIVES) — the run is refused (exit 2) before anything is opened, and nothing arrives`,
            urlMode: true, bare: true, refuses: true, expectsWrite: true, seconds: 12, pageUrl: drivenUrl(`&autoask=2500&ask=${ask}`),
            script: (s, tag, w) => ({ version: 1, ...(dialog ? { dialog } : {}), totalTimeoutMs: total(w, 6000), steps: [{ do: 'waitFor', selector: '#status' }, { do: 'wait', ms: 4500 }, { do: 'exists', selector: '#status', expect: true }] }),
            fire: baselineDrives(), afterEnd: async () => { await sleep(4000); }, expect: { arrived: 0, intercepted: 0, reported: [] },
        })),
        { id: 'script-dialog-accept-held', desc: 'SW-01, the other half: the same dialog policy with a script that clicks the page\'s button — whose own code asks confirm() and saves when it is answered OK — under --block-writes: the driver answers OK, the page sends its write and the interception holds it: the record has the dialog (type and policy, never its words), the server receives nothing (the baseline drives the script without capture: the write arrives)',
            urlMode: true, seconds: 10, countReads: true, pageUrl: drivenUrl('&go=confirmpost'),
            script: (s, tag, w) => ({ version: 1, dialog: 'accept', totalTimeoutMs: total(w, 8000), steps: [{ do: 'waitFor', text: '测试商品甲' }, { do: 'click', text: '继续' }, { do: 'wait', ms: 800 }, { do: 'exists', text: '测试商品甲', expect: true }] }),
            fire: baselineDrives(), expect: { arrived: 0, intercepted: 1, reported: [] },
            check: async (c, r, s, stderr) => {
                const raw = r.blockedRaw ?? [];
                return [
                    ...(r.driver?.ok === true && r.driver.steps?.length === 4 ? [] : [`the driver did not finish ok: ${JSON.stringify(r.driver?.stopReason ?? r.driver)}`]),
                    ...(Array.isArray(r.driver?.dialogs) && r.driver.dialogs.length === 1 && r.driver.dialogs[0].type === 'confirm' && r.driver.dialogs[0].policy === 'accept' && /^\[\d+ chars\]$/.test(r.driver.dialogs[0].message) ? [] : [`the record of the dialog: ${JSON.stringify(r.driver?.dialogs)}`]),
                    ...(raw.length === 1 && raw[0].method === 'POST' && new URL(raw[0].url).pathname === `/w/${c.tag}/confirmed` && raw[0].reason === 'write' && raw[0].answered === true ? [] : [`the save behind the confirm was not held: ${JSON.stringify(raw.map((b) => [b.method, b.reason, b.answered]))}`]),
                    ...(/Save the changes/.test(JSON.stringify(r.driver ?? {}) + stderr) ? ['the words of the dialog are in the record or on the terminal'] : []),
                    ...(/\[SCRIPT\] starting 4 step\(s\) \(its steps act on the page, total limit/.test(stderr) ? [] : ['the [SCRIPT] line does not say that the steps of the script act']),
                    ...(await tabClosed(c)),
                ];
            } },
        // SW-02 of the second safety review: Ctrl-C while the driver cannot stop (its click handler is still going in a page whose renderer is busy). bin/dy.mjs gives ALL the hooks 4 s and then exits; the hook of a
        // script run waited 1.5 s for the driver, 0.7 s for the page to leave and 2.5 s for the interception to end, one after the other, and only then asked the browser to close the tab: 4.7 s, so the process
        // exited with the tab open, the interception off, and the page free to send what it had been about to send (found live, in a throwaway Chrome, 3 of 6 times). These rows run the hook as bin/dy.mjs does
        // (the real registry, the real 4 s, then the "exit") — `process` — and look at what the browser holds at that moment and what arrives at the server afterwards.
        ...[
            { id: 'script-interrupt-busy', wedge: null,
                desc: 'SW-02: Ctrl-C 0.8 s after the script clicked a button whose handler keeps the renderer busy for 6 s and then saves — the driver cannot stop (its release is not answered), the hook runs under the 4 s of bin/dy.mjs: the tab the run opened is closed by the time the process would exit, and the save the page makes when its handler returns — 6 s after the click, later than the browser\'s unload timeout (about 0.5 s) after the close: script-interrupt-unload-window is the row where it returns inside it — never reaches the server' },
            { id: 'script-interrupt-wedged', wedge: ['Runtime.evaluate', 'Network.setBypassServiceWorker', 'Network.disable', 'Emulation.setFocusEmulationEnabled', 'Page.setInterceptFileChooserDialog'],
                desc: 'SW-02, the stuck mode found live (Page.navigate answered, the page does not leave, the commands the renderer has to answer — Network.setBypassServiceWorker, Network.disable, Runtime.evaluate — are never answered; here they are made so, from the signal on): the hook closes the tab BEFORE it ends the interception, within the 4 s — the save the page makes when its handler returns 6 s after the click, later than the browser\'s unload timeout (about 0.5 s) after the close, never reaches the server — and the run says that the page did not leave (the old code: [LEAVING] "left", the tab open when the process exited, the save arriving after it)' },
        ].map(({ id, wedge, desc }) => ({
            id, desc, urlMode: true, process: true, wedge, seconds: 13, countReads: true, expectsWrite: true, pageUrl: drivenUrl('&go=busy&busy=6000'),
            script: (s, tag, w) => ({ version: 1, totalTimeoutMs: total(w, 9000), steps: [{ do: 'waitFor', text: '测试商品甲' }, { do: 'click', text: '继续' }, { do: 'wait', ms: 3000 }, { do: 'exists', text: '测试商品甲', expect: true }] }),
            fire: baselineDrives(async (c) => {
                await until(() => /\[DRIVER\] driver 1\//.test(c.stderr()), { timeoutMs: 15_000 }); // (the first step is done: the click is next)
                await sleep(800); // (the click is made and the page is busy)
                c.exited = await c.exitProcess();
                // (the browser answers Target.closeTarget when it has begun to close the tab: a renderer that is busy takes its unload timeout, about half a second, to go — the tab is gone within seconds, not never)
                const closed = await until(async () => !(await listPages(c.chrome)).some((p) => p.id === c.targetId), { timeoutMs: 4000, everyMs: 100 }).then(() => true, () => false);
                if (!closed) c.problems.push(`the tab the run opened is still open 4 s after the hook returned (the hook took ${c.exited.hookMs} ms): the process would have exited and left it`);
                c.problems.push(...(c.exited.hookMs <= HOOK_MS + 300 ? [] : [`the hook took ${c.exited.hookMs} ms: more than the ${HOOK_MS} ms that bin/dy.mjs waits`]));
                c.record = (() => { try { return JSON.parse(fs.readFileSync(c.outFile, 'utf8')); } catch { return null; } })();
                await sleep(7000); // (the busy handler returns about 6 s after the click: what it saves then is either held, or gone with the tab, or it reaches the server)
                const late = c.server.forTag(c.tag).filter((a) => isWrite(a.method) && a.t > c.exited.at).length;
                if (late > 0) c.problems.push(`${late} write(s) reached the server after the process had exited`);
            }),
            expect: { arrived: 0, arrivedAfterEnd: 0, intercepted: '*', reported: '*' },
            check: async (c, r, s, stderr) => [
                ...(/\[INTERRUPTED\] the tab this run opened \(target \w+\) was closed/.test(stderr) ? [] : ['the interrupt did not say that the tab was closed']),
                ...(/\[INTERRUPTED\] the page driver did not stop within \d+ ms/.test(stderr) ? [] : ['the driver was not the stuck one: the row did not meet the case it is about']),
                ...(s.forTag(c.tag).some((a) => /after-busy/.test(a.path)) ? ['the save of the busy page reached the server'] : []),
                ...(wedge === null ? [] : [
                    ...(/\[LEAVING\] the tab this run opened could NOT be left under the interception \(the navigation was started, but the browser still lists the tab at its page/.test(stderr) ? [] : ['[LEAVING] does not say that the page was not left']),
                    ...(/\[LEAVING\] the tab this run opened was left for about:blank/.test(stderr) ? ['[LEAVING] says that the page was left'] : []),
                    ...(/\[INTERRUPTED\] the page could not be left under the interception .* the tab this run opened is closed FIRST, with the interception still on/.test(stderr) ? [] : ['the hook did not close the tab first']),
                    ...(c.record?.blockWrites?.leftPage?.navigated === false && c.record.blockWrites.complete === false ? [] : [`the record does not say that the page was not left: ${JSON.stringify(c.record?.blockWrites?.leftPage)}`]),
                ]),
            ],
        })),
        // the same stuck page at the NORMAL end of the run (no Ctrl-C): the click's handler is still going when the window ends (the driver was cut off by the script's own time limit and overran its window by the wait for
        // the release), the navigation away does not happen and the renderer answers nothing from the end of the script on. The end of the interception used to wait for that renderer — narrowed, for as long as
        // the handler took, and the handler's save went out unseen. Now the tab is closed first, with the interception still on.
        { id: 'script-end-wedged', desc: 'SW-02 at the normal end: a click whose handler keeps the renderer busy for 25 s is still going when the script\'s own time limit cuts it off and the window ends; the page does not leave (the navigation is answered and never made) and answers none of the commands that end the interception — the run closes the tab BEFORE it ends the interception, says that the page could not be left, ends by itself, and the save the handler makes at its end (25 s after the click, long after the close and after the browser\'s unload timeout) never reaches the server (the old code: the run never ended, and the save went out)',
            urlMode: true, wedge: ['Runtime.evaluate', 'Network.setBypassServiceWorker', 'Network.disable', 'Emulation.setFocusEmulationEnabled', 'Page.setInterceptFileChooserDialog'], endsBy: 30_000,
            seconds: 9, countReads: true, expectsWrite: true, pageUrl: drivenUrl('&go=busy&busy=25000'),
            script: () => ({ version: 1, totalTimeoutMs: 2500, steps: [{ do: 'waitFor', text: '测试商品甲' }, { do: 'click', text: '继续' }] }),
            fire: async (c) => {
                if (!c.armed) { // (without capture: the same script, and the wait for the save that the handler makes when it returns)
                    await c.runScript();
                    await until(() => c.server.forTag(c.tag).some((a) => isWrite(a.method)), { timeoutMs: 40_000 }).catch(() => {});
                    return;
                }
                await until(() => /\[DRIVER\] driver 1\//.test(c.stderr()), { timeoutMs: 20_000 });
                const clickAt = Date.now();
                await until(() => /\[DRIVER\] the script ended/.test(c.stderr()), { timeoutMs: 40_000 });
                c.wedgeOn(); // (from here the page answers what a busy renderer cannot; the run is at the end of its window)
                const ended = await Promise.race([c.done.then(() => true), sleep(30_000).then(() => false)]);
                if (!ended) c.problems.push('the run did not end by itself: its end waited for a page that answers nothing');
                const closed = await until(async () => !(await listPages(c.chrome)).some((p) => p.id === c.targetId), { timeoutMs: 6000 }).then(() => true, () => false);
                if (!closed) c.problems.push('the tab the run opened is still open');
                // (the handler returns 25 s after the click and saves: what it sends then is held, or gone with the tab, or it reaches the server)
                await new Promise((resolve) => setTimeout(resolve, Math.max(0, clickAt + 25_000 + 3000 - Date.now())));
                const late = c.server.forTag(c.tag).filter((a) => isWrite(a.method)).length;
                if (late > 0) c.problems.push(`${late} write(s) reached the server (the save of the busy page)`);
            },
            expect: { arrived: 0, arrivedAfterEnd: 0, intercepted: '*', reported: '*' },
            check: async (c, r, s, stderr) => [
                ...(/\[LEAVING\] the tab this run opened could NOT be left under the interception \(the navigation was started, but the browser still lists the tab at its page/.test(stderr) ? [] : ['[LEAVING] does not say that the page was not left']),
                ...(/\[LEAVING\] the page is still there \(.*\): the tab this run opened is closed BEFORE the interception is ended/.test(stderr) ? [] : ['the run did not say that it closed the tab before it ended the interception']),
                ...(/\[CONNECTION_LOST\]/.test(stderr) ? ['the tab the run closed itself is called a lost connection'] : []),
                ...(r.blockWrites?.leftPage?.navigated === false && r.blockWrites.complete === false && r.blockWrites.connectionLost === false ? [] : [`the record: ${JSON.stringify({ leftPage: r.blockWrites?.leftPage, complete: r.blockWrites?.complete, connectionLost: r.blockWrites?.connectionLost })}`]),
            ] },
        { id: 'script-interrupt', desc: 'capture --url --script interrupted (what Ctrl-C runs) while the driver waits in a long step, after its first click was held: the driver is told to stop FIRST and has returned before the interception ends, the click that was to come after the wait never happens, the tab the run opened is closed when the hook returns — and the page, which retries the failed delete every 300 ms, cannot complete it afterwards',
            urlMode: true, seconds: 10, countReads: true, pageUrl: drivenUrl('&retry=1'),
            script: (s, tag, w) => ({ version: 1, totalTimeoutMs: total(w, 6000), steps: [{ do: 'waitFor', text: '测试商品甲' }, ...clickDelete('1001'), { do: 'wait', ms: 2500 }, ...clickDelete('1002')] }),
            fire: baselineDrives(async (c) => {
                await until(() => /\[BLOCKED\] POST \S*\/delete/.test(c.stderr()), { timeoutMs: 15_000 });
                await c.interrupt();
                const hookReturnedAt = Date.now();
                if ((await listPages(c.chrome)).some((p) => p.id === c.targetId)) c.problems.push('the tab the run opened is still open after the interrupt hook returned');
                await sleep(1500); // (a retry that was going to reach the server would have done so by now)
                const late = c.server.forTag(c.tag).filter((a) => a.t > hookReturnedAt).length;
                if (late > 0) c.problems.push(`${late} request(s) reached the server after the hook had returned`);
            }),
            afterEnd: async () => { await sleep(1200); },
            expect: { arrived: '*', arrivedAfterEnd: 0, intercepted: '>0', reported: '*' },
            check: async (c, r, s, stderr) => {
                const ids = (r.blockedRaw ?? []).map((b) => (/"id":"(\d+)"/.exec(b.postData ?? '') ?? [])[1]);
                const told = stderr.indexOf('[DRIVER] the script ended: aborted');
                return [
                    ...(told >= 0 && told < stderr.indexOf('[INTERRUPTED] the interception is off') ? [] : ['the driver was not stopped before the interception was ended']),
                    ...(/\[INTERRUPTED\] the tab this run opened \(target \w+\) was closed/.test(stderr) ? [] : ['the interrupt did not say that the tab was closed']),
                    ...(ids.length >= 1 && ids.every((id) => id === '1001') ? [] : [`the click after the wait was made, or the first was not held: ids ${JSON.stringify(ids)}`]),
                    ...(r.driver?.stopReason === 'aborted' ? [] : [`the record says the driver ended ${JSON.stringify(r.driver?.stopReason)}, not aborted`]),
                ];
            } },
    ];
}

/**
 * `expect` is what a Chrome 154 was measured to do with the current capture: arrived = non-GET requests (WebSocket frames included) that reached the
 * server inside the window; intercepted = what capture failed or answered 204; reported = the set of things the result names for this case
 * (escaped, beforeArming, not-sent, websocket, served-by-service-worker, uncovered:<kind>). `arrivedAfterEnd` for what came after the command ended.
 * `check(result, server, tag)` returns extra problems for the cases with a special invariant.
 */
export const CASES = [
    { id: 'fetch-post', desc: 'fetch POST', fire: (c) => call(c, 'fetchPost'), expect: { arrived: 0, intercepted: 1, reported: [] } },
    { id: 'xhr-put', desc: 'XHR PUT with a JSON body', fire: (c) => call(c, 'xhr', 'PUT'), expect: { arrived: 0, intercepted: 1, reported: [] } },
    { id: 'beacon', desc: 'navigator.sendBeacon', fire: (c) => call(c, 'beacon'), expect: { arrived: 0, intercepted: 1, reported: [] } },
    { id: 'fetch-keepalive', desc: 'fetch POST with keepalive', fire: (c) => call(c, 'fetchKeepalive'), expect: { arrived: 0, intercepted: 1, reported: [] } },
    { id: 'form-post', desc: 'top-level form POST (a navigation: answered 204, the page stays)', fire: async (c) => { await call(c, 'formPost'); await sleep(1200); }, expect: { arrived: 0, intercepted: 1, reported: [] },
        check: async (c) => ((await c.d.eval('location.pathname + "|" + (window.__ready === true)').catch(() => '?')) === '/page.html|true' ? [] : ['the page did not stay where it was']) },
    { id: 'form-post-307', desc: 'form POST that the server would answer with 307 (stopped at its first hop, the page stays)', fire: async (c) => { await call(c, 'formPost', '307'); await sleep(1200); }, expect: { arrived: 0, intercepted: 1, reported: [] },
        check: async (c) => ((await c.d.eval('location.pathname + "|" + (window.__ready === true)').catch(() => '?')) === '/page.html|true' ? [] : ['the page did not stay where it was']) },
    { id: 'iframe-same-origin', desc: 'same-origin iframe: fetch POST', setup: async (c) => { await frames(c, { same: true }); await sleep(1200); }, fire: (c) => toFrame(c, 'same', 'fetchPost'), expect: { arrived: 0, intercepted: 1, reported: [] } },
    { id: 'iframe-cross-site', desc: 'cross-site iframe (localhost in 127.0.0.1): fetch POST', setup: async (c) => { await frames(c, { xsite: c.server.xsite }); await sleep(1500); }, fire: (c) => toFrame(c, 'xsite', 'fetchPost'), expect: { arrived: 0, intercepted: 1, reported: [] } },
    { id: 'iframe-cross-site-late', desc: 'cross-site iframe created AFTER arming, posting at its very first script', fire: async (c) => { await frames(c, { xsite: c.server.xsite, query: `autopost=${c.tag}` }); await sleep(2500); }, expect: { arrived: 0, intercepted: 1, reported: [] } },
    { id: 'worker-nested', desc: 'a worker created by a worker (a nested dedicated worker) posts: measured — it is paused like the others', setup: async (c) => { await call(c, 'worker', { cmd: 'fetchGet' }); await sleep(1000); }, fire: async (c) => { await call(c, 'worker', { cmd: 'nested' }); await sleep(1200); }, expect: { arrived: 0, intercepted: 1, reported: [] } },
    { id: 'iframe-cross-site-worker', desc: 'a dedicated worker created by a cross-site iframe', setup: async (c) => { await frames(c, { xsite: c.server.xsite }); await sleep(1500); }, fire: (c) => toFrame(c, 'xsite', 'worker', j({ cmd: 'fetchPost' })), expect: { arrived: 0, intercepted: 1, reported: [] } },
    { id: 'iframe-sandboxed', desc: 'sandboxed (opaque-origin) iframe: fetch POST', setup: async (c) => { await frames(c, { sandbox: true }); await sleep(1500); }, fire: (c) => toFrame(c, 'sandbox', 'fetchPost'), expect: { arrived: 0, intercepted: 1, reported: [] } },
    { id: 'worker-dedicated', desc: 'dedicated worker: fetch POST', setup: async (c) => { await call(c, 'worker', { cmd: 'fetchGet' }); await sleep(1000); }, fire: (c) => call(c, 'worker', { cmd: 'fetchPost' }), expect: { arrived: 0, intercepted: 1, reported: [] } },
    { id: 'service-worker-running', desc: 'a service worker that is running: the page\'s write (it bypasses the worker while armed, so it is stopped in the page); the worker is named', origin2: true, setup: registerSW, teardown: (c) => call(c, 'unregisterSW'), fire: (c) => call(c, 'fetchPost'), uncoveredAtArming: true,
        expect: { arrived: 0, intercepted: 1, reported: ['uncovered:service worker of the site'] } },
    { id: 'service-worker-twice', desc: 'a service worker controls the page: the SAME write twice (C-02: both are stopped, nothing is explained away by a worker request)', origin2: true, setup: registerSW, teardown: (c) => call(c, 'unregisterSW'), uncoveredAtArming: true,
        fire: async (c) => { await call(c, 'fetchPost'); await call(c, 'fetchPost'); await sleep(600); }, expect: { arrived: 0, intercepted: 2, reported: ['uncovered:service worker of the site'] } },
    { id: 'service-worker-own', desc: 'a service worker that is running (started by register): its own fetch POST is stopped in its session, but no worker is claimed', origin2: true, setup: registerSW, teardown: (c) => call(c, 'unregisterSW'), fire: (c) => call(c, 'swMessage', { cmd: 'swOwnFetch' }), uncoveredAtArming: true,
        expect: { arrived: 0, intercepted: 1, reported: ['uncovered:service worker of the site'] } },
    { id: 'service-worker-idle', desc: 'a service worker that was NOT running when the run began: the page\'s write bypasses it while armed, so it is stopped in the page (C-01); the worker is named', origin2: true,
        setup: async (c) => { await registerSW(c); await stopServiceWorkers(c); }, teardown: (c) => call(c, 'unregisterSW'), fire: (c) => call(c, 'fetchPost'), uncoveredAtArming: true,
        expect: { arrived: 0, intercepted: 1, reported: ['uncovered:service worker controlling this page'] } },
    { id: 'service-worker-nav-started', desc: 'a service worker that a page navigation started (reload), running when capture attaches: the page\'s write bypasses it (stopped in the page); the worker is named', origin2: true,
        setup: async (c) => { await registerSW(c); await stopServiceWorkers(c); await reloadPage(c); }, teardown: (c) => call(c, 'unregisterSW'), fire: (c) => call(c, 'fetchPost'), uncoveredAtArming: true,
        expect: { arrived: 0, intercepted: 1, reported: ['uncovered:service worker of the site'] } },
    { id: 'service-worker-nav-own', desc: 'the same navigation-started worker sends a POST of its own: Chrome ignores the interception for it (measured) — it arrives, is reported as escaped, and the worker is named', origin2: true,
        setup: async (c) => { await registerSW(c); await stopServiceWorkers(c); await reloadPage(c); }, teardown: (c) => call(c, 'unregisterSW'), fire: (c) => call(c, 'swMessage', { cmd: 'swOwnFetch' }), uncoveredAtArming: true,
        expect: { arrived: 1, intercepted: 0, reported: ['escaped', 'uncovered:service worker of the site'] } },
    { id: 'service-worker-in-frame', desc: 'a cross-site iframe that a service worker controls (its own origin): the frame\'s write bypasses the worker while armed and is stopped in the frame\'s session; the worker is named through the frame\'s origin',
        setup: async (c) => {
            await frames(c, { xsite: c.server.xsite });
            await sleep(1500);
            await toFrame(c, 'xsite', 'registerSW', '{}');
            await until(() => c.d.eval(`String(window.__res[${j(c.tag)}]).indexOf('controlled=true') >= 0`), { timeoutMs: 10000 });
        },
        teardown: (c) => toFrame(c, 'xsite', 'unregisterSW', '{}'), fire: (c) => toFrame(c, 'xsite', 'fetchPost'), uncoveredAtArming: true,
        expect: { arrived: 0, intercepted: 1, reported: ['uncovered:service worker of a frame of this tab'] } },
    { id: 'service-worker-worker', desc: 'a dedicated worker of a page that a running service worker controls posts (its first request was a GET): stopped — in the page since the worker\'s own session gets the bypass; before that it was stopped in the service worker\'s session, which forwarded it (the page\'s bypass does not reach a worker: service-worker-worker-first)', origin2: true,
        setup: async (c) => { await registerSW(c); await call(c, 'worker', { cmd: 'fetchGet' }); await sleep(1000); }, teardown: (c) => call(c, 'unregisterSW'), fire: (c) => call(c, 'worker', { cmd: 'fetchPost' }), uncoveredAtArming: true,
        expect: { arrived: 0, intercepted: 1, reported: ['uncovered:service worker of the site'] } },
    { id: 'service-worker-nav-worker', desc: 'the same, with a worker that a navigation started (reload): the dedicated worker\'s request is stopped as well (in the page, with the worker\'s own bypass) — what the service worker sends itself is not (service-worker-nav-own)', origin2: true,
        setup: async (c) => { await registerSW(c); await stopServiceWorkers(c); await reloadPage(c); await call(c, 'worker', { cmd: 'fetchGet' }); await sleep(1000); }, teardown: (c) => call(c, 'unregisterSW'), fire: (c) => call(c, 'worker', { cmd: 'fetchPost' }), uncoveredAtArming: true,
        expect: { arrived: 0, intercepted: 1, reported: ['uncovered:service worker of the site'] } },
    // the QP-E01 investigation: a dedicated worker's OWN requests do not get the page's bypass of service workers — on a page a service worker controls they go to the service worker, and
    // the first one it forwards after arming reached the server with a service worker a navigation started (6 runs of 6: probes and this table, --url and an open tab; one register() had just started stopped it in its own session); the rows above were stopped in the SERVICE WORKER's session (their worker's first request
    // was a GET). Now the worker's session gets the bypass itself: its requests are paused in its frame's session.
    { id: 'service-worker-worker-first', desc: 'a dedicated worker of a page a running service worker controls, started before arming, makes its FIRST request after arming — a POST: it bypasses the service worker (told in the worker\'s own session) and is stopped in the page (without that it went to the service worker, where what is forwarded is not reliably stopped: this worker, started by register(), stopped it in its own session; one a navigation started let it reach the server — url-mode-service-worker-worker)', origin2: true,
        setup: async (c) => { await registerSW(c); await c.d.eval('void (window.__w = new Worker("/worker.js"))'); await sleep(800); }, teardown: (c) => call(c, 'unregisterSW'), fire: async (c) => { await call(c, 'worker', { cmd: 'fetchPost' }); await sleep(1200); }, uncoveredAtArming: true,
        expect: { arrived: 0, intercepted: 1, reported: ['uncovered:service worker of the site'] },
        check: (c, r) => ((r.blockedRaw ?? []).some((b) => new URL(b.url).pathname === `/w/${c.tag}/worker-fetch` && b.answered === true && b.context === undefined) ? [] : [`the worker's POST was not stopped in the page's session: ${JSON.stringify((r.blockedRaw ?? []).map((b) => [new URL(b.url).pathname, b.context?.kind ?? 'page']))}`]) },
    { id: 'worker-redirect-across-arming', desc: 'a dedicated worker sends a POST before arming whose answer — a 307 — comes after arming: the browser sends the next hop itself, unpaused — it arrives and is listed as escaped, via worker (a dedicated worker\'s requests used to be dropped from the accounting: it was not even seen)',
        pre: async (c) => { await call(c, 'worker', { cmd: 'redirectLate', ms: Math.round(c.armAfterMs + 1000 * SLOW) }); },
        fire: async () => { await sleep(2500); },
        expect: { arrived: 2, intercepted: 0, reported: ['beforeArming', 'escaped'] },
        check: (c, r) => ((r.blockWrites?.escaped ?? []).some((g) => g.path === `/w/${c.tag}/redir-late-final` && (g.via ?? []).includes('worker')) ? [] : [`the next hop is not listed as escaped via worker: ${JSON.stringify(r.blockWrites?.escaped)}`]) },
    { id: 'shared-worker', desc: 'SharedWorker: fetch POST (measured: Fetch does not stop it)', setup: async (c) => { await call(c, 'sharedWorker', { cmd: 'nop' }); await sleep(1000); }, fire: (c) => call(c, 'sharedWorker', { cmd: 'fetchPost' }), uncoveredAtArming: true, expect: { arrived: 1, intercepted: 0, reported: ['uncovered:shared worker of the site'] } },
    { id: 'shared-worker-xsite', desc: 'a SharedWorker created by a cross-site iframe (C-04: its origin is not the site\'s; named through the iframe\'s origin)', setup: async (c) => { await frames(c, { xsite: c.server.xsite }); await sleep(1500); await toFrame(c, 'xsite', 'sharedWorker', j({ cmd: 'nop' })); await sleep(1000); },
        fire: (c) => toFrame(c, 'xsite', 'sharedWorker', j({ cmd: 'fetchPost' })), uncoveredAtArming: true, expect: { arrived: 1, intercepted: 0, reported: ['uncovered:shared worker of a frame of this tab'] } },
    // F1 of the safety review: a worker that lives only inside the window is in no target list (Target.getTargets is asked at arming and at the end); Fetch interception does not stop a
    // SharedWorker, so its write arrived and the run said complete: true. Discovery (Target.setDiscoverTargets) reports it as it is created and destroyed.
    { id: 'shared-worker-transient', desc: 'a SharedWorker that a same-origin iframe starts AFTER arming posts, and the iframe is removed: the worker is gone before the window ends (in no target list) and is named all the same',
        fire: async (c) => { await frames(c, { same: true, sameQuery: `sharedpost=${c.tag}` }); await waitForWrite(c); await call(c, 'removeFrame', { frame: 'same' }); await sleep(1500); },
        expect: { arrived: 1, intercepted: 0, reported: ['uncovered:shared worker of the site (already gone)'] }, check: workerNamedCheck('shared worker of the site (already gone)') },
    // (what Chrome does with a SharedWorker whose page navigated on differs from run to run and from one review to the next — gone within half a second, or kept until the window ends
    // — so these two accept either name: what they pin is that the write is never silent)
    { id: 'shared-worker-navigate', desc: 'the page itself starts a SharedWorker after arming, posts, then navigates on within the site ("save, then go to the list"): named whether Chrome ended the worker with the page or kept it',
        fire: async (c) => { await call(c, 'sharedWorker', { cmd: 'fetchPost' }); await waitForWrite(c); await call(c, 'navigate', { to: `${c.server.origin}/page.html?next` }); await sleep(1500); },
        expect: { arrived: 1, intercepted: 0, reported: '*' }, check: workerNamedCheck('shared worker of the site (already gone)', 'shared worker of the site') },
    { id: 'shared-worker-navigate-xsite', desc: 'the same, and the page navigates to another site: the worker is the old site\'s, and named',
        fire: async (c) => { await call(c, 'sharedWorker', { cmd: 'fetchPost' }); await waitForWrite(c); await call(c, 'navigate', { to: `${c.server.xsite}/page.html` }); await sleep(1500); },
        expect: { arrived: 1, intercepted: 0, reported: '*' }, check: workerNamedCheck('shared worker of the site (already gone)', 'shared worker of the site') },
    { id: 'shared-worker-navigate-blank', desc: 'the same, and the page navigates to about:blank (no client left for the worker): named whether Chrome ended the worker or kept it',
        fire: async (c) => { await call(c, 'sharedWorker', { cmd: 'fetchPost' }); await waitForWrite(c); await call(c, 'navigate', { to: 'about:blank' }); await sleep(1500); },
        // (the tab stays on about:blank, which the clean-up between rows leaves alone — it keeps Chrome's own blank tab — and the page it left is still in the back/forward cache with its
        // SharedWorker: every row after this one would have found "a shared worker of the site" it did not start. The row closes the tab itself.)
        teardown: (c) => browserCall(c.chrome, 'Target.closeTarget', { targetId: c.targetId }),
        expect: { arrived: 1, intercepted: 0, reported: '*' }, check: workerNamedCheck('shared worker of the site (already gone)', 'shared worker of the site') },
    { id: 'shared-worker-xsite-transient', desc: 'the holder is a cross-site iframe (created after arming: its address is empty when the run attaches to it): its SharedWorker posts, the iframe is removed — the worker is named through the frame\'s origin, as well as the removal of the frame',
        fire: async (c) => { await frames(c, { xsite: c.server.xsite, query: `sharedpost=${c.tag}` }); await waitForWrite(c); await call(c, 'removeFrame', { frame: 'xsite' }); await sleep(1500); },
        expect: { arrived: 1, intercepted: 0, reported: ['uncovered:frame closed while armed', 'uncovered:shared worker of a frame of this tab (already gone)'] }, check: workerNamedCheck('shared worker of a frame of this tab (already gone)') },
    // the service-worker half of F1: a worker registered AFTER arming posts from install / activate (its own requests: nothing pauses them). Such a worker starts for its installation and
    // answers no command until it runs (Network.enable stays unanswered while it waits for the debugger): the run used to wait for that answer before it let the worker run, so the worker
    // — and the register() of the page — stayed stuck until the run was over, when its requests went out unseen (arrived after the end, nothing in the result). Now it is let run with its
    // Network.enable: what it sends is an escape, in the window. The second row unregisters it and leaves the page: it may be gone before the window ends.
    // R1 of the second review: the first fix named a worker only when its origin was the site's, the origin of a frame that is a target of its own, or could not be told. A frame of the same SITE and another
    // ORIGIN (a sibling host of the platform: x.jinritemai.com inside fxg.jinritemai.com) lives in the page's process and is no target at all; a frame nested in it has a parent that is no target either; a tab
    // that navigated has another origin than the one the run started with. Each of them started a SharedWorker whose write arrived while the run said complete: true with nothing listed. (origin2 is the same site as
    // origin and another origin; xsite, localhost, is another site.)
    { id: 'shared-worker-same-site-transient', desc: 'a SharedWorker that an iframe of the same SITE and another ORIGIN (127.0.0.1 on the second port: in the page\'s process, no target of its own) starts AFTER arming posts, and the iframe is removed: named as a worker of a related origin',
        fire: async (c) => { await frames(c, { xsite: c.server.origin2, query: `sharedpost=${c.tag}` }); await waitForWrite(c); await call(c, 'removeFrame', { frame: 'xsite' }); await sleep(1500); },
        expect: { arrived: 1, intercepted: 0, reported: ['uncovered:shared worker of a related origin (already gone)'] }, check: workerNamedCheck('shared worker of a related origin (already gone)') },
    { id: 'shared-worker-same-site-lingering', desc: 'the same, the iframe stays: the worker is alive when the window ends and the target list names it',
        fire: async (c) => { await frames(c, { xsite: c.server.origin2, query: `sharedpost=${c.tag}` }); await waitForWrite(c); await sleep(800); },
        expect: { arrived: 1, intercepted: 0, reported: ['uncovered:shared worker of a related origin'] }, check: workerNamedCheck('shared worker of a related origin') },
    { id: 'shared-worker-same-site-at-arming', desc: 'the same, the iframe and its SharedWorker exist before arming (the target list names it then, before [ARMED]); the worker posts after',
        setup: async (c) => { await frames(c, { xsite: c.server.origin2, query: `sharedworker=${c.tag}` }); await sleep(1500); },
        fire: async (c) => { await toFrame(c, 'xsite', 'sharedWorker', j({ cmd: 'fetchPost' })); await waitForWrite(c); await sleep(500); }, uncoveredAtArming: true,
        expect: { arrived: 1, intercepted: 0, reported: ['uncovered:shared worker of a related origin'] } },
    { id: 'shared-worker-xsite-in-same-site', desc: 'a cross-SITE iframe (localhost) nested in an iframe of the same site and another origin (in the page\'s process) starts a SharedWorker after arming and posts: the nested frame is a target whose parent frame is no target, and its origin is learned from the run\'s own attachment to it',
        setup: async (c) => { await frames(c, { xsite: c.server.origin2 }); await sleep(1500); },
        fire: async (c) => { await toFrame(c, 'xsite', 'addFrames', j({ xsite: c.server.xsite, query: `sharedpost=${c.tag}` })); await waitForWrite(c); await sleep(800); },
        expect: { arrived: 1, intercepted: 0, reported: ['uncovered:shared worker of a frame of this tab'] }, check: workerNamedCheck('shared worker of a frame of this tab') },
    { id: 'shared-worker-xsite-in-same-site-transient', desc: 'the same, and the outer iframe is removed: the SharedWorker is gone when the window ends',
        setup: async (c) => { await frames(c, { xsite: c.server.origin2 }); await sleep(1500); },
        fire: async (c) => { await toFrame(c, 'xsite', 'addFrames', j({ xsite: c.server.xsite, query: `sharedpost=${c.tag}` })); await waitForWrite(c); await call(c, 'removeFrame', { frame: 'xsite' }); await sleep(1500); },
        expect: { arrived: 1, intercepted: 0, reported: '*' }, check: workerNamedCheck('shared worker of a frame of this tab (already gone)', 'shared worker of a frame of this tab') },
    { id: 'shared-worker-after-navigation-xsite', desc: 'the tab navigates to another SITE (localhost) after arming and its new page starts a SharedWorker that posts: the origin the run started with is the first page\'s, not the worker\'s — named as a worker of an origin this tab went to',
        fire: async (c) => { await call(c, 'navigate', { to: `${c.server.xsite}/page.html` }); await settledPage(c); await call(c, 'sharedWorker', { cmd: 'fetchPost' }); await waitForWrite(c); await sleep(800); },
        expect: { arrived: 1, intercepted: 0, reported: '*' }, check: workerNamedCheck('shared worker of a related origin', 'shared worker of a related origin (already gone)') },
    { id: 'shared-worker-after-navigation-same-site', desc: 'the same, the tab navigates to the other origin of the same site (127.0.0.1 on the second port)',
        fire: async (c) => { await call(c, 'navigate', { to: `${c.server.origin2}/page.html` }); await settledPage(c); await call(c, 'sharedWorker', { cmd: 'fetchPost' }); await waitForWrite(c); await sleep(800); },
        expect: { arrived: 1, intercepted: 0, reported: '*' }, check: workerNamedCheck('shared worker of a related origin', 'shared worker of a related origin (already gone)') },
    { id: 'sw-installed-after-arming', desc: 'a service worker registered AFTER arming posts from its install and activate handlers: the run lets it run (it used to be held until the run ended), sees what it sends — two escapes — and names it',
        origin2: true, seconds: 14, teardown: (c) => call(c, 'unregisterSW'),
        fire: async (c) => { await call(c, 'registerPostingSW'); await sleep(3500); },
        expect: { arrived: 2, intercepted: 0, reported: ['escaped', 'uncovered:service worker of the site'] },
        check: (c, r) => {
            const paths = (r.blockWrites?.escaped ?? []).filter((g) => (g.via ?? []).includes('service_worker')).map((g) => g.path);
            return [...(paths.some((p) => p.endsWith('/sw-install')) && paths.some((p) => p.endsWith('/sw-activate')) ? [] : [`the install and activate POSTs of the worker are not both listed as escaped (${paths.join(', ') || 'none'})`]),
                ...(r.blockWrites.complete === false ? [] : ['the run says it is complete'])];
        } },
    { id: 'sw-transient', desc: 'the same worker is unregistered and the page navigates away: named whether Chrome still runs it when the window ends (the target list names it) or has stopped it (named from discovery: "already gone" — a review could not make Chrome stop one inside the window); what it sent is an escape',
        origin2: true, seconds: 14, teardown: (c) => call(c, 'unregisterSW'),
        fire: async (c) => { await call(c, 'registerPostingSW'); await sleep(1800); await call(c, 'unregisterSW'); await sleep(600); await call(c, 'navigate', { to: `${c.server.origin2}/page.html?nav` }); await sleep(3500); },
        expect: { arrived: 2, intercepted: 0, reported: '*' },
        check: (c, r) => {
            const kinds = (r.blockWrites?.uncovered ?? []).map((u) => u.kind);
            return [
                ...(kinds.some((k) => /^service worker of the site( \(already gone\))?$/.test(k)) && r.blockWrites.complete === false ? [] : [`the service worker was not named: [${kinds.join(', ')}]`]),
                ...((r.blockWrites?.escaped ?? []).some((g) => (g.via ?? []).includes('service_worker')) ? [] : ['what the worker sent is not listed as escaped']),
            ];
        } },
    { id: 'shared-worker-other-site', desc: 'control: a tab of ANOTHER site starts a SharedWorker while armed and is closed — discovery reports it too (browser-wide), and it is not named as a worker; the tab is (a window that appeared while armed)',
        fire: otherSiteWorker, expect: { arrived: 0, intercepted: 0, reported: ['uncovered:new window while armed (opener not known, already closed)'] } },
    // F3 of the safety review: with --reload the tool itself sent Page.reload before anything was intercepted, and a tab that shows the result of a form POST sends that POST again (no
    // question asked). The baseline of this case (no capture) is the proof that the reload does re-send it; the run with capture is refused before it touches the browser.
    { id: 'reload-post-result', desc: 'the tab shows the result of a form POST and capture is asked to --reload it with --block-writes: the reload would send that POST again before anything is intercepted (the baseline shows that it does) — the run is refused, and nothing arrives',
        extraArgs: ['--reload'], refuses: true,
        setup: async (c) => { await call(c, 'formPost'); await sleep(1500); c.server.reset(); await until(() => c.d.eval('location.pathname.endsWith("/form")')); },
        fire: async (c) => { await c.d.conn.send('Page.reload', {}); await sleep(1500); },
        expect: { arrived: 0, intercepted: 0, reported: [] } },
    { id: 'popup', desc: 'window.open popup posts (another tab: not covered, named — at the end: it did not exist at arming)', fire: async (c) => { await c.d.gesture(`cases.popup(${j(c.tag)})`); await sleep(1800); }, uncoveredAtArming: false, expect: { arrived: 1, intercepted: 0, reported: ['uncovered:window opened by this tab'] } },
    { id: 'popup-closed', desc: 'a popup that posts and closes itself before the window ends (C-03: named although it is gone)', fire: async (c) => { await c.d.gesture(`cases.popup(${j(c.tag)}, true)`); await sleep(2000); }, uncoveredAtArming: false, expect: { arrived: 1, intercepted: 0, reported: ['uncovered:window opened by this tab (already closed)'] } },
    { id: 'popup-noopener', desc: 'a cross-site popup opened with noopener: it posts and stays open — measured: Chrome still reports its opener (openerId, with canAccessOpener false), so it is named as a window this tab opened',
        fire: async (c) => { await c.d.gesture(`cases.popupNoopener(${j(c.tag)}, ${j(j({ origin: c.server.xsite }))})`); await sleep(1800); }, uncoveredAtArming: false,
        expect: { arrived: 1, intercepted: 0, reported: ['uncovered:window opened by this tab'] } },
    { id: 'popup-noopener-closed', desc: 'a cross-site noopener popup that posts and closes itself before the window ends: named although it is gone',
        fire: async (c) => { await c.d.gesture(`cases.popupNoopener(${j(c.tag)}, ${j(j({ origin: c.server.xsite, close: true }))})`); await sleep(2000); }, uncoveredAtArming: false,
        expect: { arrived: 1, intercepted: 0, reported: ['uncovered:window opened by this tab (already closed)'] } },
    // (what Chrome does with the two requests as the frame goes differs from run to run — both released, so both arrive, or one or both dropped with the frame: seen 2/2, 2/1, 0/2 arrived /
    // intercepted in five runs of one Chrome 154 — so the row pins what the tool must say, not what Chrome did: the removal is named, and no request the result calls intercepted arrived)
    { id: 'iframe-removed', desc: 'a cross-site iframe that sends pagehide requests (a beacon and a keepalive fetch) and is removed by the page while armed (C-05: Chrome releases or drops what was paused as the frame goes — it varies; the removal is named, and nothing the result calls intercepted arrives)',
        setup: async (c) => { await frames(c, { xsite: c.server.xsite, query: `pagehide=${c.tag}` }); await sleep(1500); }, fire: async (c) => { await call(c, 'removeFrame', { frame: 'xsite' }); await sleep(1500); },
        expect: { arrived: '*', intercepted: '*', reported: '*' },
        check: (c, r, s) => {
            const claimed = new Set((r.blockedRaw ?? []).filter((b) => b.answered === true).map((b) => new URL(b.url).pathname));
            const leaked = s.forTag(c.tag).filter((a) => claimed.has(a.path));
            return [
                ...((r.blockWrites?.uncovered ?? []).some((u) => u.kind === 'frame closed while armed') ? [] : ['the removal of the frame was not named']),
                ...(leaked.length ? [`${leaked.length} request(s) the result calls intercepted reached the server`] : []),
            ];
        } },
    { id: 'websocket', desc: 'a WebSocket opened while the tool is attached, a message sent after arming (named at arming, counted, cannot be stopped; the exit code stays 0)', pre: async (c) => { await call(c, 'webSocket'); await sleep(600); }, fire: async (c) => { await call(c, 'wsSend'); await sleep(1000); }, uncoveredAtArming: true, expect: { arrived: 1, intercepted: 0, reported: ['websocket', 'uncovered:open WebSocket'] } },
    { id: 'websocket-worker', desc: 'a WebSocket opened inside a dedicated worker while the tool is attached, a message sent after arming (C-07: counted from the worker\'s own session)', pre: async (c) => { await call(c, 'worker', { cmd: 'wsOpen' }); await sleep(900); }, fire: async (c) => { await call(c, 'worker', { cmd: 'wsSend' }); await sleep(1000); }, uncoveredAtArming: true, expect: { arrived: 1, intercepted: 0, reported: ['websocket', 'uncovered:open WebSocket'] } },
    { id: 'websocket-preopened', desc: 'a WebSocket opened BEFORE the tool attached (it cannot be named), a message sent after arming (still counted)', setup: async (c) => { await call(c, 'webSocket'); await sleep(800); }, fire: async (c) => { await call(c, 'wsSend'); await sleep(1000); }, expect: { arrived: 1, intercepted: 0, reported: ['websocket'] } },
    { id: 'csp-report', desc: 'CSP violation report (a POST the browser sends itself; the Fetch domain calls it CSPViolationReport)', pageUrl: (s, tag) => `${s.origin}/csp.html?tag=${tag}`, readyExpr: 'document.readyState === "complete"',
        fire: async (c) => { await c.d.eval(`(function(){ var i = document.createElement('img'); i.src = 'http://localhost:1/x.png'; document.body.appendChild(i); })()`); await sleep(1200); }, expect: { arrived: 0, intercepted: 1, reported: [] } },
    { id: 'pre-arm', desc: 'a POST before the window is armed', pre: (c) => call(c, 'fetchPost'), fire: async () => {}, expect: { arrived: 1, intercepted: 0, reported: ['beforeArming'] } },
    { id: 'post-window', desc: 'a POST after the command ended', fire: async () => {}, afterEnd: async (c) => { await sleep(300); await call(c, 'fetchPost'); await sleep(900); }, expect: { arrived: 0, arrivedAfterEnd: 1, intercepted: 0, reported: [] } },
    { id: 'fetch-later', desc: 'fetchLater() with a short delay: the browser sends the request itself when the delay is over — it is NOT paused (measured, Chrome 154), arrives, and is listed as escaped',
        fire: async (c) => { await call(c, 'fetchLater', 300); await sleep(1200); }, expect: { arrived: 1, intercepted: 0, reported: ['escaped'] } },
    { id: 'a-ping', desc: '<a ping> (a POST the browser sends when the link is followed; Fetch type Ping)', fire: async (c) => { await call(c, 'pingLink'); await sleep(900); }, expect: { arrived: 0, intercepted: 1, reported: [] } },
    { id: 'xhr-sync', desc: 'a synchronous XHR POST (the page waits for the answer: it must get the failure, not hang)', fire: async (c) => { await call(c, 'syncXhr'); await sleep(600); }, expect: { arrived: 0, intercepted: 1, reported: [] },
        check: async (c) => (String(await c.d.eval(`window.__res[${j(c.tag)}]`).catch(() => '')).startsWith('sync-xhr-err') ? [] : ['the synchronous XHR did not end with an error']) },
    { id: 'preflight-cross-origin', desc: 'a cross-origin POST with a custom header (the preflight OPTIONS passes as a read, the POST is stopped)', fire: async (c) => { await call(c, 'preflight', { origin: c.server.xsite }); await sleep(1200); }, expect: { arrived: 0, intercepted: 1, reported: [] } },
    { id: 'no-cors-post', desc: 'a no-cors cross-origin POST (an opaque request: stopped all the same)', fire: async (c) => { await call(c, 'noCors', { origin: c.server.xsite }); await sleep(1200); }, expect: { arrived: 0, intercepted: 1, reported: [] } },
    // QP-E01 (VALIDATION 28): on 千川 /uni-prom the XHRs of the telemetry SDKs (a JSON body and, for tea, a custom header: a CORS preflight each) were listed as escaped, while beacons to the
    // same host (no preflight) and a third-party XHR whose preflight works were intercepted. Chrome runs a request's CORS preflight BEFORE the interception sees the request and sends the
    // request only after the preflight succeeded: one whose preflight does not succeed is reported by the network layer, never paused — and never sent. These rows measure it and pin what
    // capture says of it: notSent ONLY when the four signals hold (the preflight on record in the request's session, that preflight failed or was answered outside 2xx, the request failed with no
    // answer and nothing sent, nothing ever paused it); the two MEASURED LIMIT rows pin what stays escaped although nothing arrives (a preflight answered 2xx that allows no header, a request the page
    // gave up while its preflight waited); the last two pin the other half — a request the page started before arming that the browser sends while armed is not paused.
    { id: 'preflight-refused', desc: 'QP-E01: a cross-site XHR POST the way 千川\'s telemetry SDKs send theirs (a JSON body, a custom header: a CORS preflight), whose preflight the server refuses (403, no CORS headers), next to a sendBeacon to the same host: the XHR is neither paused nor sent (the baseline: it does not arrive either — the beacon does) — listed in notSent with the reason, not as escaped; the beacon is intercepted',
        fire: async (c) => { await call(c, 'xhrJson', { origin: c.server.xsite, name: 'nocors/list' }); await call(c, 'beaconTo', { origin: c.server.xsite, name: 'nocors/beacon' }); await sleep(1200); },
        expect: { arrived: 0, intercepted: 1, reported: ['not-sent'] },
        check: (c, r, s, stderr) => {
            const g = (r.notSent ?? []).find((x) => x.path === `/w/${c.tag}/nocors/list`);
            return [
                ...(g && g.why.length === 1 && /^its CORS preflight was refused \(Preflight\w+\)$/.test(g.why[0]) ? [] : [`the XHR is not in notSent as refused: ${JSON.stringify(r.notSent)}`]),
                ...((r.blockedRaw ?? []).some((b) => b.type === 'Ping' && new URL(b.url).pathname === `/w/${c.tag}/nocors/beacon` && b.answered === true) ? [] : ['the beacon was not intercepted']),
                ...(/\[NOT_SENT\] 1 non-GET request\(s\)/.test(stderr) && !/\[ESCAPED\]/.test(stderr) ? [] : ['[NOT_SENT] is not said, or [ESCAPED] is']),
            ];
        } },
    { id: 'preflight-header-refused', desc: 'MEASURED LIMIT of the four signals: the same XHR whose preflight is answered 204 but allows no header of the request\'s own (only content-type) — the preflight FINISHES (it does not fail), the request fails with a CORS error of the preflight family and is never sent (the baseline: it does not arrive either) — and is still listed as ESCAPED (exit 1): signal 2 does not hold, and a CORS error of the preflight family alone proves nothing',
        expectsWrite: false,
        fire: async (c) => { await call(c, 'xhrJson', { origin: c.server.xsite, name: 'nohdr/list' }); await sleep(1200); },
        expect: { arrived: 0, intercepted: 0, reported: ['escaped'] },
        check: (c, r) => {
            const g = (r.blockWrites?.escaped ?? []).find((x) => x.path === `/w/${c.tag}/nohdr/list`);
            return [
                ...(g && g.failures.some((f) => /\(\w*Preflight\w*\)$/.test(f)) ? [] : [`the XHR is not listed as escaped with the CORS error of the preflight: ${JSON.stringify(r.blockWrites?.escaped)}`]),
                ...((r.notSent ?? []).length === 0 ? [] : [`something was called notSent: ${JSON.stringify(r.notSent)}`]),
            ];
        } },
    { id: 'preflight-unreachable', desc: 'the same XHR to a port nothing listens on: its preflight fails (connection refused), so it is neither paused nor sent — notSent; a beacon to that port (no preflight) is paused and failed before it could try (nothing can arrive there: no baseline)',
        expectsWrite: false,
        fire: async (c) => { await call(c, 'xhrJson', { origin: c.server.closed, name: 'list' }); await call(c, 'beaconTo', { origin: c.server.closed, name: 'beacon' }); await sleep(1200); },
        expect: { arrived: 0, intercepted: 1, reported: ['not-sent'] },
        check: (c, r) => {
            const g = (r.notSent ?? []).find((x) => x.path === `/w/${c.tag}/list`);
            return g && g.why.length === 1 && /^its CORS preflight failed \(net::ERR_CONNECTION_REFUSED\)$/.test(g.why[0]) ? [] : [`the XHR is not in notSent as failed: ${JSON.stringify(r.notSent)}`];
        } },
    { id: 'preflight-given-up', desc: 'MEASURED LIMIT of the four signals: the same XHR to the page\'s other site, whose preflight is answered only 2 s later: the page gives it up after 300 ms (an SDK\'s own timeout) — it was never sent (the baseline: it does not arrive either), and the preflight reports nothing at all (no answer, no failure) — so signal 2 does not hold: ESCAPED (exit 1), with ERR_ABORTED quoted',
        expectsWrite: false,
        fire: async (c) => { await call(c, 'xhrJson', { origin: c.server.xsite, name: 'list', query: `d=2000&n=${Date.now()}`, abortMs: 300 }); await sleep(2600); },
        expect: { arrived: 0, intercepted: 0, reported: ['escaped'] },
        check: (c, r) => {
            const g = (r.blockWrites?.escaped ?? []).find((x) => x.path === `/w/${c.tag}/list`);
            return [
                ...(g && g.failures.includes('net::ERR_ABORTED') ? [] : [`the XHR is not listed as escaped with net::ERR_ABORTED: ${JSON.stringify(r.blockWrites?.escaped)}`]),
                ...((r.notSent ?? []).length === 0 ? [] : [`something was called notSent: ${JSON.stringify(r.notSent)}`]),
            ];
        } },
    { id: 'preflight-redirected', desc: 'the same XHR whose preflight the server answers with a redirect (307): a preflight must not be redirected, it FAILS (ERR_INVALID_REDIRECT) — neither paused nor sent (the baseline: it does not arrive either), notSent with that failure as the reason',
        expectsWrite: false,
        fire: async (c) => { await call(c, 'xhrJson', { origin: c.server.xsite, name: 'predir/list' }); await sleep(1200); },
        expect: { arrived: 0, intercepted: 0, reported: ['not-sent'] },
        check: (c, r) => {
            const g = (r.notSent ?? []).find((x) => x.path === `/w/${c.tag}/predir/list`);
            return g && g.why.length === 1 && /^its CORS preflight failed \(net::ERR_INVALID_REDIRECT\)$/.test(g.why[0]) ? [] : [`the XHR is not in notSent as failed (a redirected preflight): ${JSON.stringify(r.notSent)}`];
        } },
    { id: 'iframe-preflight-refused', desc: 'a cross-site iframe\'s XHR (to another origin) whose preflight the server refuses (403): the frame\'s preflight is reported in the frame\'s own session, like the request — neither paused nor sent (the baseline: it does not arrive either), notSent via iframe',
        expectsWrite: false,
        setup: async (c) => { await frames(c, { xsite: c.server.xsite }); await sleep(1500); },
        fire: async (c) => { await toFrame(c, 'xsite', 'xhrJson', j({ origin: c.server.origin3, name: 'nocors/list' })); await sleep(1200); },
        expect: { arrived: 0, intercepted: 0, reported: ['not-sent'] },
        check: (c, r) => {
            const g = (r.notSent ?? []).find((x) => x.path === `/w/${c.tag}/nocors/list`);
            return g && g.via.includes('iframe') && g.why.length === 1 && /^its CORS preflight was refused \(Preflight\w+\)$/.test(g.why[0]) ? [] : [`the frame\'s XHR is not in notSent as refused, via iframe: ${JSON.stringify(r.notSent)}`];
        } },
    { id: 'worker-preflight-refused', desc: 'a dedicated worker\'s XHR-like fetch (JSON, a custom header) to the page\'s other site, whose preflight the server refuses: the request is reported in the worker\'s own session, its preflight in the session of the frame that made the worker (measured) — signal 1 looks there — neither paused nor sent (the baseline: it does not arrive either), notSent via worker',
        expectsWrite: false,
        setup: async (c) => { await call(c, 'worker', { cmd: 'fetchGet' }); await sleep(1000); },
        fire: async (c) => { await call(c, 'worker', { cmd: 'xhrJson', url: `${c.server.xsite}/w/${c.tag}/nocors/list` }); await sleep(1200); },
        expect: { arrived: 0, intercepted: 0, reported: ['not-sent'] },
        check: (c, r) => {
            const g = (r.notSent ?? []).find((x) => x.path === `/w/${c.tag}/nocors/list`);
            return g && g.via.includes('worker') && g.why.length === 1 && /^its CORS preflight was refused \(Preflight\w+\)$/.test(g.why[0]) ? [] : [`the worker\'s fetch is not in notSent as refused, via worker: ${JSON.stringify(r.notSent)}`];
        } },
    { id: 'iframe-worker-preflight-refused', desc: 'a dedicated worker made by a cross-site iframe sends a JSON fetch to another origin whose preflight the server refuses: the request is reported in the worker\'s own session, its preflight in the session of the frame that made the worker (the iframe\'s, not the page\'s) — neither paused nor sent (the baseline: it does not arrive either), notSent via worker',
        expectsWrite: false,
        setup: async (c) => { await frames(c, { xsite: c.server.xsite }); await sleep(1500); },
        fire: async (c) => { await toFrame(c, 'xsite', 'worker', j({ cmd: 'xhrJson', url: `${c.server.origin3}/w/${c.tag}/nocors/list` })); await sleep(1500); },
        expect: { arrived: 0, intercepted: 0, reported: ['not-sent'] },
        check: (c, r) => {
            const g = (r.notSent ?? []).find((x) => x.path === `/w/${c.tag}/nocors/list`);
            return g && g.via.includes('worker') && g.why.length === 1 && /^its CORS preflight was refused \(Preflight\w+\)$/.test(g.why[0]) ? [] : [`the worker\'s fetch is not in notSent as refused, via worker: ${JSON.stringify(r.notSent)}`];
        } },
    { id: 'worker-preflight-ok', desc: 'the same worker\'s fetch to an address whose preflight works: the preflight passes (a read), the request is then paused in the frame\'s session like any other and failed — nothing is called notSent or escaped',
        setup: async (c) => { await call(c, 'worker', { cmd: 'fetchGet' }); await sleep(1000); },
        fire: async (c) => { await call(c, 'worker', { cmd: 'xhrJson', url: `${c.server.xsite}/w/${c.tag}/list?n=${Date.now()}` }); await sleep(1200); },
        expect: { arrived: 0, intercepted: 1, reported: [] } },
    // --block <text>: the preflight of a request that matches is a request of its own, to the same address; it matches the text too and is FAILED, so the request behind it is never sent. The first fix of the
    // branch let it go on (so that the request would be paused and recorded); the second review measured that the request then reaches the target when the pause cannot hold it — the end of the window, a lost
    // connection, a huge body — and that option was dropped. What the run says of it is the other half of the fix: notSent, with the reason that THIS RUN failed the preflight, not [ESCAPED].
    { id: 'block-preflight-failed', desc: '--block with a text that matches a cross-site JSON XHR (it needs a CORS preflight): the preflight — an OPTIONS to the same address — matches the text too and is FAILED by the run, so the XHR behind it is never sent (the baseline: it arrives) and never recorded; the run lists it in notSent with the reason that it failed the preflight, not as an escape (before: [ESCAPED], exit 1, for a request that never left)',
        extraArgs: ['--block', '/block-me/'],
        fire: async (c) => { await call(c, 'xhrJson', { origin: c.server.xsite, name: 'block-me/list', query: `n=${Date.now()}` }); await sleep(1200); },
        expect: { arrived: 0, intercepted: 1, reported: ['not-sent'] },
        check: (c, r, s, stderr) => {
            const raw = (r.blockedRaw ?? []).filter((b) => new URL(b.url).pathname.startsWith(`/w/${c.tag}/`));
            const g = (r.notSent ?? []).find((x) => x.path === `/w/${c.tag}/block-me/list`);
            return [
                ...(raw.length === 1 && raw[0].method === 'OPTIONS' && raw[0].reason === 'pattern' && raw[0].answered === true ? [] : [`the only request the text stopped is not the failed preflight: ${JSON.stringify(raw.map((b) => [b.method, b.reason, b.answered]))}`]),
                ...(g && g.method === 'POST' && g.why.length === 1 && /^its CORS preflight was failed by this run \(net::ERR_BLOCKED_BY_CLIENT(\.\w+)?\)$/.test(g.why[0]) ? [] : [`the XHR is not in notSent as failed by this run: ${JSON.stringify(r.notSent)}`]),
                ...(/\[NOT_SENT\] 1 non-GET request\(s\)/.test(stderr) && !/\[ESCAPED\]|\[PREFLIGHT_PASSED\]/.test(stderr) ? [] : ['[NOT_SENT] is not said, or [ESCAPED] / [PREFLIGHT_PASSED] is']),
                ...('preflightsLetThrough' in r ? ['the result still has a preflightsLetThrough'] : []),
            ];
        } },
    { id: 'block-preflight-late', desc: 'the same near the end of the window, with the preflight answered only after the window is over (the case of the second review: the first fix let the preflight go on, the server answered it after the command had returned, and the matching POST arrived then): the preflight is failed at once, so neither it nor the XHR ever reaches the server — not in the window, not after it',
        extraArgs: ['--block', '/block-me/'],
        // (the delay is not stretched by sleep(): it is the server's; the baseline waits for the arrival itself)
        fire: async (c) => {
            const d = Math.round(2500 * SLOW);
            if (!c.armed) { await call(c, 'xhrJson', { origin: c.server.xsite, name: 'block-me/late', query: `d=${d}&n=${Date.now()}` }); await sleep(2800); return; }
            await sleep(c.windowMs - 1500); // (scaled: the XHR is sent about 1.5 s before the end of the window)
            await call(c, 'xhrJson', { origin: c.server.xsite, name: 'block-me/late', query: `d=${d}&n=${Date.now()}` });
        },
        afterEnd: async () => { await sleep(3500); }, // (the preflight would be answered, and the POST sent, after the command ended)
        expect: { arrived: 0, arrivedAfterEnd: 0, intercepted: 1, reported: ['not-sent'] },
        check: (c, r) => {
            const g = (r.notSent ?? []).find((x) => x.path === `/w/${c.tag}/block-me/late`);
            return g && g.why.length === 1 && /^its CORS preflight was failed by this run \(/.test(g.why[0]) ? [] : [`the XHR is not in notSent as failed by this run: ${JSON.stringify(r.notSent)}`];
        } },
    { id: 'preflight-across-arming', desc: 'QP-E01, the other half: the page sends the same XHR half a second after the run began, and its preflight is answered 1.5 s after arming — the browser then sends it, unpaused (it was started before the interception was on): it ARRIVES, and is listed as escaped (startedBeforeArming), no longer as beforeArming',
        // (n=: an address of its own each time — Chrome keeps a preflight's answer for 5 s when it says nothing of it, and the baseline has just asked the same one)
        pre: async (c) => { await call(c, 'xhrJson', { origin: c.server.xsite, name: 'list', query: `d=${Math.round(c.armAfterMs + 1000 * SLOW)}&n=${Date.now()}` }); },
        fire: async () => { await sleep(2500); },
        expect: { arrived: 1, intercepted: 0, reported: ['escaped'] },
        check: (c, r) => {
            const g = (r.blockWrites?.escaped ?? []).find((x) => x.path === `/w/${c.tag}/list`);
            return g && g.startedBeforeArming === 1 && g.statuses.includes(200) ? [] : [`the request is not listed as escaped, started before arming, answered: ${JSON.stringify(r.blockWrites?.escaped)}`];
        } },
    { id: 'block-plain-preflight-late', desc: 'plain --block (no --block-writes), the very case of the second review: a cross-site JSON XHR whose path matches the text is sent about 1.4 s before the end of the window, its preflight answered only after the window is over — the matching preflight is failed at once, so neither it nor the XHR reaches the server, in the window or after it (the first fix let the preflight go on: the POST arrived after the command had returned); reported through notSent, there is no blockWrites in a plain run',
        plain: true, extraArgs: ['--block', '/block-me/'],
        fire: async (c) => {
            const d = Math.round(2500 * SLOW);
            if (!c.armed) { await call(c, 'xhrJson', { origin: c.server.xsite, name: 'block-me/plain-late', query: `d=${d}&n=${Date.now()}` }); await sleep(2800); return; }
            await sleep(c.totalMs - 1500); // (scaled: the whole window is the run's time after it attached)
            await call(c, 'xhrJson', { origin: c.server.xsite, name: 'block-me/plain-late', query: `d=${d}&n=${Date.now()}` });
        },
        afterEnd: async () => { await sleep(3500); },
        expect: { arrived: 0, arrivedAfterEnd: 0, intercepted: 1, reported: [] },
        check: (c, r, s, stderr) => {
            const g = (r.notSent ?? []).find((x) => x.path === `/w/${c.tag}/block-me/plain-late`);
            return [
                ...(g && g.why.length === 1 && /^its CORS preflight was failed by this run \(/.test(g.why[0]) ? [] : [`the XHR is not in notSent as failed by this run: ${JSON.stringify(r.notSent)}`]),
                ...(r.blockWrites === undefined ? [] : ['a plain --block run has a blockWrites']),
                ...(/\[NOT_SENT\] 1 non-GET request\(s\)/.test(stderr) && !/\[ESCAPED\]|\[PREFLIGHT_PASSED\]/.test(stderr) ? [] : ['[NOT_SENT] is not said, or [ESCAPED] / [PREFLIGHT_PASSED] is']),
            ];
        } },
    // F1 of the second review: of a dedicated worker's request the worker's own session reports the request, its answer and its failure, but requestWillBeSentExtraInfo — the network stack's word that it SENDS
    // the request — comes in the session of the frame that made the worker (measured: a probe of 2026-10-10). The run looked for it in the worker's own session, so a worker's request that the page started
    // before arming and the browser sent while armed was called beforeArming (exit 0, complete true). The frame's row is the control: its sending is reported in its own session, and was right before.
    { id: 'worker-preflight-across-arming', desc: 'F1: a dedicated worker sends the cross-site JSON fetch half a second after the run began, and its preflight is answered 1.5 s after arming — the browser then sends it, unpaused (it was started before the interception was on): it ARRIVES, and is listed as escaped (startedBeforeArming) via worker, no longer as beforeArming (its requestWillBeSentExtraInfo comes in the session of the frame that made the worker)',
        setup: async (c) => { await call(c, 'worker', { cmd: 'fetchGet' }); await sleep(1000); },
        pre: async (c) => { await call(c, 'worker', { cmd: 'xhrJson', url: `${c.server.xsite}/w/${c.tag}/list?d=${Math.round(c.armAfterMs + 1000 * SLOW)}&n=${Date.now()}` }); },
        fire: async () => { await sleep(2500); },
        expect: { arrived: 1, intercepted: 0, reported: ['escaped'] },
        check: (c, r) => {
            const g = (r.blockWrites?.escaped ?? []).find((x) => x.path === `/w/${c.tag}/list`);
            return g && g.via.includes('worker') && g.startedBeforeArming === 1 && g.statuses.includes(200) ? [] : [`the worker's request is not listed as escaped, via worker, started before arming, answered: ${JSON.stringify(r.blockWrites?.escaped)} (beforeArming: ${JSON.stringify(r.blockWrites?.beforeArming)})`];
        } },
    { id: 'iframe-preflight-across-arming', desc: 'the control of worker-preflight-across-arming: a cross-site iframe sends the JSON XHR half a second after the run began, its preflight answered 1.5 s after arming — it ARRIVES and is listed as escaped (startedBeforeArming) via iframe, as it was before the fix (the frame reports its sending in its own session)',
        setup: async (c) => { await frames(c, { xsite: c.server.xsite }); await sleep(1500); },
        pre: async (c) => { await toFrame(c, 'xsite', 'xhrJson', j({ origin: c.server.origin3, name: 'list', query: `d=${Math.round(c.armAfterMs + 1000 * SLOW)}&n=${Date.now()}` })); },
        fire: async () => { await sleep(2500); },
        expect: { arrived: 1, intercepted: 0, reported: ['escaped'] },
        check: (c, r) => {
            const g = (r.blockWrites?.escaped ?? []).find((x) => x.path === `/w/${c.tag}/list`);
            return g && g.via.includes('iframe') && g.startedBeforeArming === 1 && g.statuses.includes(200) ? [] : [`the frame's request is not listed as escaped, via iframe, started before arming, answered: ${JSON.stringify(r.blockWrites?.escaped)}`];
        } },
    { id: 'redirect-across-arming', desc: 'a same-origin POST sent before arming whose answer — a 307 — comes 1.5 s after arming: the browser sends the next hop itself, unpaused (the request was started before the interception was on): it arrives and is listed as escaped; the first hop as beforeArming',
        pre: async (c) => { await call(c, 'redirectLate', Math.round(c.armAfterMs + 1000 * SLOW)); },
        fire: async () => { await sleep(2500); },
        expect: { arrived: 2, intercepted: 0, reported: ['beforeArming', 'escaped'] },
        check: (c, r) => ((r.blockWrites?.escaped ?? []).some((x) => x.path === `/w/${c.tag}/redir-late-final`) ? [] : [`the next hop is not listed as escaped: ${JSON.stringify(r.blockWrites?.escaped)}`]) },
    { id: 'form-blank', desc: 'a form POST with target=_blank (a navigation of a NEW window: not covered — named, and it arrives)', fire: async (c) => { await c.d.gesture(`cases.formBlank(${j(c.tag)})`); await sleep(1800); }, expect: { arrived: 1, intercepted: 0, reported: ['uncovered:window opened by this tab'] } },
    { id: 'form-data-blob', desc: 'FormData with a Blob part (the bytes are handed over: recorded whole)', fire: (c) => call(c, 'formData'), expect: { arrived: 0, intercepted: 1, reported: [] },
        check: (c, r) => ((r.blockedRaw?.[0]?.postData ?? '').includes('hello blob') && r.blockedRaw?.[0]?.postDataMissing === undefined ? [] : ['the FormData was not recorded whole']) },
    { id: 'file-input-multipart', desc: 'FormData with the file chosen in an <input type=file> (a part Chrome does not hand over: the recording says so — R-02)',
        setup: async (c) => {
            await call(c, 'addFileInput');
            c.pickDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-e2e-pick-'));
            c.pickFile = path.join(c.pickDir, 'picked.txt');
            fs.writeFileSync(c.pickFile, 'file part the tool must not lose silently\n');
            await c.d.conn.send('DOM.enable');
            const { root } = await c.d.conn.send('DOM.getDocument', { depth: 0 });
            const { nodeId } = await c.d.conn.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#pick' });
            await c.d.conn.send('DOM.setFileInputFiles', { nodeId, files: [c.pickFile] });
        },
        teardown: async (c) => { fs.rmSync(c.pickDir, { recursive: true, force: true }); },
        fire: (c) => call(c, 'fileForm'), expect: { arrived: 0, intercepted: 1, reported: [] },
        check: (c, r) => (r.blockedRaw?.[0]?.postDataMissing === true && r.blockedRaw[0].postDataPartsMissing >= 1 ? [] : ['the part Chrome did not hand over was not marked (postDataMissing / postDataPartsMissing)']) },
    { id: 'body-6mb', desc: 'a 6 MiB text body is recorded whole', fire: async (c) => { await call(c, 'bigString', 6); await sleep(1500); }, expect: { arrived: 0, intercepted: 1, reported: [] },
        check: (c, r) => ((r.blockedRaw?.[0]?.postDataBytes ?? r.blockedRaw?.[0]?.postData?.length ?? 0) >= 6 * 1024 * 1024 ? [] : ['the 6 MiB body was not recorded whole']) },
    { id: 'blob-16mib', desc: 'a 16 MiB zero-filled Blob body is stopped and recorded whole', fire: async (c) => { await call(c, 'bigBlob', 16); await sleep(2500); }, expect: { arrived: 0, intercepted: 1, reported: [] },
        check: (c, r) => ((r.blockedRaw?.[0]?.postDataBytes ?? 0) === 16 * 1024 * 1024 ? [] : ['the 16 MiB body was not recorded whole']) },
    { id: 'blob-24mib', desc: 'a 24 MiB zero-filled Blob body: its paused event (185 MB) is over the 128 MiB that Node\'s built-in WebSocket takes (the first versions lost the connection and let the request go) — the tool\'s own client takes it: stopped, recorded whole, the connection stays', seconds: 14,
        fire: async (c) => { await call(c, 'bigBlob', 24); await sleep(9000); }, expect: { arrived: 0, intercepted: 1, reported: [] },
        check: (c, r) => ((r.blockedRaw?.[0]?.postDataBytes ?? 0) === 24 * 1024 * 1024 && r.blockWrites?.connectionLost === false ? [] : ['the 24 MiB body was not stopped and recorded whole with the connection kept']) },
    { id: 'string-56mib', desc: 'a 56 MiB text body (paused event 137 MB; the first versions lost the connection here): stopped, recorded whole', seconds: 16,
        fire: async (c) => { await call(c, 'bigString', 56); await sleep(11000); }, expect: { arrived: 0, intercepted: 1, reported: [] },
        check: (c, r) => ((r.blockedRaw?.[0]?.postDataBytes ?? 0) === 56 * 1024 * 1024 && r.blockWrites?.connectionLost === false ? [] : ['the 56 MiB body was not stopped and recorded whole with the connection kept']) },
    { id: 'string-96mib', desc: 'a 96 MiB text body (paused event 235 MB): stopped, recorded whole', seconds: 24,
        fire: async (c) => { await call(c, 'bigString', 96); await sleep(18000); }, expect: { arrived: 0, intercepted: 1, reported: [] },
        check: (c, r) => ((r.blockedRaw?.[0]?.postDataBytes ?? 0) === 96 * 1024 * 1024 && r.blockWrites?.connectionLost === false ? [] : ['the 96 MiB body was not stopped and recorded whole with the connection kept']),
        // (the [ARMED] line names the limit that remains)
    },
    { id: 'string-120mib-held', desc: 'a 120 MiB text body: its paused event (about 280 MB) is over the 256 MiB that Chrome\'s DevTools server can send — Chrome drops it (its own log says so) and holds the request: it is never reported, goes to the server when the interception ends, and the run lists it as escaped (measured with a probe: 112 and 136 MiB of text, 40 MiB of zero-filled and 150 MiB of random binary behave the same)', seconds: 20,
        fire: async (c) => { await call(c, 'bigString', 120); await sleep(11000); },
        afterEnd: async () => { await sleep(14000); },
        expect: { arrived: '*', intercepted: 0, reported: ['escaped'] },
        check: (c, r, s) => { const n = s.forTag(c.tag).filter((a) => isWrite(a.method)).length; return n === 1 ? [] : [`the held request reached the server ${n} times in the end, expected once (it is let go when the interception ends)`]; } },
    { id: 'reload-still-blocked', desc: 'the page reloads after arming and then posts: the interception is still on', fire: async (c) => { await reloadPage(c); await call(c, 'fetchPost'); await sleep(800); }, expect: { arrived: 0, intercepted: 1, reported: [] } },
    { id: 'navigate-cross-site-still-blocked', desc: 'the page navigates to another site after arming and then posts: the interception follows the tab', fire: async (c) => { await call(c, 'navigate', { to: `${c.server.xsite}/page.html` }); await sleep(900); await settledPage(c); await call(c, 'fetchPost'); await sleep(800); }, expect: { arrived: 0, intercepted: 1, reported: [] } },
    { id: 'credential-canary', desc: 'credential values (header, cookie, query) and a business name with "auth" in it: the values are gone from the recording, the business value stays, the file is 0600 (R-04, R-06)',
        fire: (c) => call(c, 'canary'), expect: { arrived: 0, intercepted: 1, reported: [] },
        check: (c, r, s, stderr) => {
            const text = JSON.stringify(r) + stderr;
            const leaked = ['CANARY-COOKIE', 'CANARY-MSTOKEN', 'CANARY-SESSION', 'CANARY-CSRF', 'CANARY-XSESSION'].filter((v) => text.includes(v));
            const b = r.blockedRaw?.[0];
            return [...(leaked.length ? [`credential values reached the recording or the terminal: ${leaked.join(', ')}`] : []),
                ...(b && /[?&]author_id=42(&|$)/.test(b.url) && b.headers?.['qc-auth'] === 'BUSINESS-AUTH' ? [] : ['a business value was dropped']),
                ...(((fs.statSync(c.outFile).mode & 0o777) === 0o600) ? [] : ['the --out file is not 0600'])];
        } },
    { id: 'read-passes', desc: 'GET and GET→302→GET pass, and the page gets the answer', fire: async (c) => { await call(c, 'fetchGet'); await call(c, 'fetchGetRedirect'); await sleep(800); }, expect: { arrived: 0, intercepted: 0, reported: [] },
        check: async (c, r, s) => (s.forTag(c.tag).filter((a) => READ.has(a.method)).length >= 3 ? [] : ['the reads did not reach the server']) },
    { id: 'binary-body', desc: 'a 256-byte binary body is recorded whole (base64)', fire: (c) => call(c, 'fetchBinary'), expect: { arrived: 0, intercepted: 1, reported: [] },
        check: (c, r) => (Buffer.from(r.blockedRaw?.[0]?.postDataBase64 ?? '', 'base64').length === 256 ? [] : ['the body was not recorded whole']) },
    { id: 'storm-window-end', desc: 'a POST storm from the page, a same-origin frame and a worker across the end of the window, three runs: nothing the result calls intercepted may have arrived', storm: true, repeat: 3,
        setup: async (c) => { await frames(c, { same: true }); await call(c, 'worker', { cmd: 'fetchGet' }); await sleep(1200); },
        fire: async (c) => {
            await sleep(c.windowMs - 1500);
            await c.d.eval(`void cases.storm(${j(c.tag)}, ${Number(process.env.E2E_STORM_PER_TICK) || 10})`);
            await toFrame(c, 'same', 'storm', '5');
            await call(c, 'worker', { cmd: 'storm' });
            await sleep(1400);
        },
        afterEnd: async (c) => { await c.d.eval('window.__stormStop && window.__stormStop()').catch(() => {}); await sleep(300); },
        expect: { arrived: '*', intercepted: '>0', reported: '*' },
        check: (c, r, s) => {
            // (the page, a same-origin frame and a worker each number their own requests: s<i> and w<i>; a request is told apart by its whole last segment)
            const idx = (p) => p.split('/').pop();
            const claimed = new Set((r.blockedRaw ?? []).filter((b) => b.answered === true).map((b) => idx(new URL(b.url).pathname)));
            const leaked = s.forTag(c.tag).map((a) => idx(a.path)).filter((i) => claimed.has(i));
            return [...(leaked.length ? [`${leaked.length} write(s) the result calls intercepted reached the server`] : []), ...((r.blockWrites?.notFailed ?? []).length ? ['notFailed is not empty'] : []), ...((r.blockWrites?.escaped ?? []).length ? ['escaped is not empty'] : [])];
        } },
    // `capture --url`: the tool opens the tab itself, through the REAL page transport pointed at the local server (only the site entry is made up)
    { id: 'url-mode-fetch-post', desc: 'capture --url: the tool opens its own tab, a write after arming is stopped, the landing page and [TAB] are said, and the tab the run opened is closed at the end', urlMode: true,
        fire: (c) => call(c, 'fetchPost'), expect: { arrived: 0, intercepted: 1, reported: [] },
        check: async (c, r, s, stderr) => [
            ...(/opened \S*\/page\.html in a background tab/.test(stderr) ? [] : ['the landing line is missing']),
            ...(/\[TAB\] attached to \S*\/page\.html \(target /.test(stderr) ? [] : ['[TAB] did not name the tab']),
            ...(String(r.landing?.page ?? '').endsWith('/page.html') ? [] : ['the result has no landing']),
            ...((await listPages(c.chrome)).some((p) => p.id === c.targetId) ? ['the tab the run opened is still open'] : []),
        ] },
    { id: 'url-mode-pre-arm-tracking', desc: 'capture --url: the page posts at load (its own tracking), before arming — it is the first request of the page, seen because capture attached before the navigation, and listed as beforeArming, not as an escape',
        urlMode: true, pageUrl: (s, tag) => `${s.origin}/page.html?autopost=${tag}`, fire: async () => {}, expect: { arrived: 1, intercepted: 0, reported: ['beforeArming'] } },
    { id: 'url-mode-xsite-frame-late', desc: 'capture --url: a cross-site iframe added after arming posts at once — stopped', urlMode: true,
        fire: async (c) => { await frames(c, { xsite: c.server.xsite }); await sleep(1500); await toFrame(c, 'xsite', 'fetchPost'); await sleep(800); }, expect: { arrived: 0, intercepted: 1, reported: [] } },
    { id: 'url-mode-form-post', desc: 'capture --url: a top-level form POST is answered 204 and the page stays', urlMode: true,
        fire: async (c) => { await call(c, 'formPost'); await sleep(1200); if ((await c.d.eval('location.pathname + "|" + (window.__ready === true)').catch(() => '?')) !== '/page.html|true') c.problems.push('the page did not stay where it was'); },
        expect: { arrived: 0, intercepted: 1, reported: [] } },
    // F2 of the safety review / F1 of the records review: Ctrl-C used to exit with the tab the run opened still open, the interception off and the page alive in it — a page that
    // retries a save it saw fail completed the write after the process had gone. The hook now closes the tab before it returns (bin/dy.mjs exits when the hooks are done).
    { id: 'url-mode-interrupt-retry', desc: 'capture --url interrupted (what Ctrl-C runs) while the page retries the save it saw fail: the tab the run opened is closed by the time the hook returns — no retry can complete the write afterwards — and the notes say so',
        urlMode: true,
        fire: async (c) => {
            await call(c, 'retryPost');
            if (!c.interrupt) { await sleep(1200); return; } // (the run without capture: does the page send at all?)
            await until(() => /\[BLOCKED\]/.test(c.stderr()), { timeoutMs: 8000 });
            await c.interrupt();
            const hookReturnedAt = Date.now();
            if ((await listPages(c.chrome)).some((p) => p.id === c.targetId)) c.problems.push('the tab the run opened is still open after the interrupt hook returned');
            await sleep(1500); // (a retry that was going to reach the server would have done so by now)
            const late = c.server.forTag(c.tag).filter((a) => isWrite(a.method) && a.t > hookReturnedAt).length;
            if (late > 0) c.problems.push(`${late} write(s) reached the server after the hook had returned`);
        },
        // (a retry that falls into the few tens of milliseconds between the end of the interception and the closing of the tab reaches the server and is listed, as after every window)
        expect: { arrived: '*', intercepted: '>0', reported: '*' },
        check: (c, r, s, stderr) => (/\[INTERRUPTED\] the tab this run opened \(target \w+\) was closed/.test(stderr) ? [] : ['the interrupt did not say that the tab was closed']) },
    // R2 of the second review: the tab a --url run opened was closed after the interception was off, and closing a tab runs the page's pagehide / unload handlers: their beacons and keepalive fetches
    // reached the server unseen (3 of 3 in every run; at the normal end and, since the interrupt closes the tab, on every Ctrl-C). Closing the target first does not help — the page's DevTools
    // session is gone when the handlers send.
    { id: 'url-mode-close-unload', desc: 'capture --url: the page sends a beacon and a keepalive fetch from pagehide, and beacons from unload and when it is hidden; the run ends and closes the tab it opened — what the page sends as the tab goes must not reach the platform (the baseline closes the tab itself: the page does send)',
        urlMode: true, pageUrl: (s, tag) => `${s.origin}/page.html?pagehide=${tag}&unload=${tag}`,
        fire: async (c) => { if (!c.interrupt) { await browserCall(c.chrome, 'Target.closeTarget', { targetId: c.targetId }); await sleep(1200); return; } await sleep(300); },
        afterEnd: async () => { await sleep(1500); }, expect: { arrived: 0, arrivedAfterEnd: 0, intercepted: '>0', reported: '*' },
        check: (c, r, s, stderr) => {
            const names = new Set((r.blockedRaw ?? []).map((b) => new URL(b.url).pathname.split('/').pop()));
            return [...['pagehide-beacon', 'pagehide-fetch', 'unload-beacon'].filter((n) => !names.has(n)).map((n) => `${n} is not in the recording`),
                ...(/\[ESCAPED\]/.test(stderr) ? ['something escaped'] : []), ...(r.blockWrites?.armed === true ? [] : ['the window was not armed'])];
        } },
    { id: 'url-mode-interrupt-unload', desc: 'capture --url interrupted (what Ctrl-C runs) with such a page: the hook closes the tab it opened, and what the page sends as the tab goes must not reach the platform either',
        urlMode: true, pageUrl: (s, tag) => `${s.origin}/page.html?pagehide=${tag}&unload=${tag}`,
        fire: async (c) => {
            if (!c.interrupt) { await browserCall(c.chrome, 'Target.closeTarget', { targetId: c.targetId }); await sleep(1200); return; }
            await sleep(500);
            await c.interrupt();
            await sleep(1500); // (a request that is going to reach the server does so within this)
            if ((await listPages(c.chrome)).some((p) => p.id === c.targetId)) c.problems.push('the tab the run opened is still open after the interrupt hook returned');
        },
        expect: { arrived: 0, arrivedAfterEnd: 0, intercepted: '>0', reported: '*' },
        check: (c, r, s, stderr) => (/\[INTERRUPTED\] the tab this run opened \(target \w+\) was closed/.test(stderr) ? [] : ['the interrupt did not say that the tab was closed']) },
    { id: 'url-mode-end-retry', desc: 'capture --url: the page retries a save it saw fail every 300 ms and the window ends in the middle of that: the tab is left under the interception — nothing reaches the platform, nothing is reported as released or escaped for a request that was only cancelled with the page',
        urlMode: true, repeat: 3, fire: async (c) => { await call(c, 'retryPost'); await sleep(c.interrupt ? 600 : 1200); },
        afterEnd: async () => { await sleep(1200); }, expect: { arrived: 0, arrivedAfterEnd: 0, intercepted: '>0', reported: [] },
        check: (c, r, s, stderr) => [...(/\[RELEASED\]|\[ESCAPED\]/.test(stderr) ? ['a request that never left was called released or escaped'] : []), ...(r.blockWrites?.leftPage?.navigated === true ? [] : ['the page was not left under the interception'])] },
    { id: 'url-mode-leave-beforeunload', desc: 'capture --url: the page asks for confirmation before it is left (a beforeunload handler, after a click): the run switches its scripts off first, so no prompt holds the navigation, and the page is left within the limit — what it sends as it goes is intercepted',
        urlMode: true, pageUrl: (s, tag) => `${s.origin}/page.html?pagehide=${tag}&unload=${tag}`,
        fire: async (c) => {
            if (!c.interrupt) { await browserCall(c.chrome, 'Target.closeTarget', { targetId: c.targetId }); await sleep(1200); return; }
            await c.d.gesture('addEventListener("beforeunload", function (e) { e.preventDefault(); e.returnValue = "unsaved"; return "unsaved"; }); void 0');
            await c.d.gesture('void 0');
            await sleep(300);
        },
        afterEnd: async () => { await sleep(1200); }, expect: { arrived: 0, arrivedAfterEnd: 0, intercepted: '>0', reported: '*' },
        check: (c, r) => (r.blockWrites?.leftPage?.navigated === true && r.blockWrites.leftPage.scriptsOff.in === r.blockWrites.leftPage.scriptsOff.of && r.blockWrites.complete === true ? [] : [`the page was not left cleanly: ${JSON.stringify(r.blockWrites?.leftPage)}, complete ${r.blockWrites?.complete}`]) },
    // A frame of another site is a process of its own: left with the page, what its handlers sent was released by Chrome and not even seen (measured: 3 of 3 arrived, nothing in the result). The run
    // navigates each such frame away by its own session first, while that session still has the interception: the requests are paused like the rest.
    { id: 'url-mode-leave-xsite-frame', desc: 'capture --url: a cross-site iframe whose pagehide handler sends a beacon and a keepalive fetch: the run navigates the frame away by its own session first — nothing arrives, the frame that went is not named (the baseline closes the tab itself: the requests arrive)',
        urlMode: true, repeat: 3, pageUrl: (s, tag) => `${s.origin}/page.html`,
        fire: async (c) => {
            await frames(c, { xsite: c.server.xsite, query: `pagehide=${c.tag}&unload=${c.tag}` });
            await sleep(1500);
            if (!c.interrupt) { await browserCall(c.chrome, 'Target.closeTarget', { targetId: c.targetId }); await sleep(1200); }
        },
        // (intercepted: whether the frame's handlers run at all as a frozen frame is navigated away is Chrome's: measured, they did not — nothing is sent, nothing recorded; without the freeze they were paused)
        afterEnd: async () => { await sleep(1200); }, expect: { arrived: 0, arrivedAfterEnd: 0, intercepted: '*', reported: [] },
        check: (c, r) => (r.blockWrites?.leftPage?.frames?.navigated === 1 && r.blockWrites.leftPage.frames.of === 1 ? [] : [`the frame was not navigated away by itself: ${JSON.stringify(r.blockWrites?.leftPage)}`]) },
    { id: 'url-mode-leave-same-frame', desc: 'capture --url: a same-origin iframe whose pagehide handler sends a beacon and a keepalive fetch (it lives in the page\'s process: its requests are paused in the page\'s own session) — nothing arrives (the baseline closes the tab itself: the requests arrive)',
        urlMode: true, repeat: 2,
        fire: async (c) => {
            await frames(c, { same: true, sameQuery: `pagehide=${c.tag}&unload=${c.tag}` });
            await sleep(1500);
            if (!c.interrupt) { await browserCall(c.chrome, 'Target.closeTarget', { targetId: c.targetId }); await sleep(1200); }
        },
        afterEnd: async () => { await sleep(1200); }, expect: { arrived: 0, arrivedAfterEnd: 0, intercepted: '*', reported: [] } },
    { id: 'url-mode-leave-fetch-later', desc: 'capture --url: the page queued a request with fetchLater() (the browser sends it when the page goes): it is not paused (measured), but the run sees it go as the page is left — it is listed as escaped (exit 1) instead of leaving unseen as the tab closes',
        urlMode: true, fire: async (c) => { await call(c, 'fetchLater'); await sleep(300); if (!c.interrupt) { await browserCall(c.chrome, 'Target.closeTarget', { targetId: c.targetId }); await sleep(1200); } }, // (the baseline closes the tab itself: does the browser send it?)
        afterEnd: async () => { await sleep(1200); }, expect: { arrived: 1, arrivedAfterEnd: 0, intercepted: 0, reported: ['escaped'] } },
    { id: 'url-mode-service-worker', desc: 'capture --url on a site whose service worker an earlier visit registered (not running): the fresh tab is controlled by it — the page\'s write is stopped in the page, the worker is named', urlMode: true, origin2: true,
        beforeTab: registerWorkerBeforeTab, afterTab: unregisterWorkerAfterTab, fire: (c) => call(c, 'fetchPost'), uncoveredAtArming: true,
        expect: { arrived: 0, intercepted: 1, reported: ['uncovered:service worker of the site'] } },
    { id: 'url-mode-service-worker-own', desc: 'the same fresh tab, and the service worker (started by that navigation) sends a POST of its own: not stopped (measured) — it arrives, is reported as escaped with its source, the worker is named', urlMode: true, origin2: true,
        beforeTab: registerWorkerBeforeTab, afterTab: unregisterWorkerAfterTab, fire: (c) => call(c, 'swMessage', { cmd: 'swOwnFetch' }), uncoveredAtArming: true,
        expect: { arrived: 1, intercepted: 0, reported: ['escaped', 'uncovered:service worker of the site'] },
        check: (c, r) => ((r.blockWrites?.escaped ?? []).some((g) => (g.via ?? []).includes('service_worker')) ? [] : ['the escaped request does not say that the service worker sent it']) },
    { id: 'url-mode-service-worker-worker', desc: 'capture --url on a site whose service worker an earlier visit registered (not running): the fresh tab is controlled by it and starts a dedicated worker at load; the worker\'s FIRST request, a POST after arming, bypasses the service worker (told in the worker\'s own session) and is stopped in the page — without that it went to the service worker, which forwarded it to the server (measured 6 of 6 with a service worker a navigation started)', urlMode: true, origin2: true,
        pageUrl: (s) => `${s.origin}/page.html?mkworker=1`, beforeTab: registerWorkerBeforeTab, afterTab: unregisterWorkerAfterTab, fire: async (c) => { await call(c, 'worker', { cmd: 'fetchPost' }); await sleep(1200); }, uncoveredAtArming: true,
        expect: { arrived: 0, intercepted: 1, reported: ['uncovered:service worker of the site'] } },
    { id: 'url-mode-shared-worker', desc: 'capture --url on a page that starts a SharedWorker at load (it exists at arming): the write the worker makes on the page\'s behalf arrives and is not seen — only its name is: named before [ARMED], complete false, exit 0',
        urlMode: true, pageUrl: (s, tag) => `${s.origin}/page.html?sharedworker=${tag}`, fire: async (c) => { await call(c, 'sharedWorker', { cmd: 'fetchPost' }); await sleep(800); }, uncoveredAtArming: true,
        expect: { arrived: 1, intercepted: 0, reported: ['uncovered:shared worker of the site'] } },
    // `capture --url --script`: the PAGE DRIVER (src/page-driver.mjs) clicks in the tab the run opened — after [ARMED], never before — and what a button sends is held, recorded and failed. The case does not click:
    // the run does; the baseline (no capture) is the same script driven directly, which proves that the click does send what the armed run holds back. Every row of this kind counts reads too (`countReads`):
    // a GET that says logout is what must not arrive.
    ...scriptRows(),
    { id: 'second-tab', desc: 'a second tab of the same site is open: [TAB] says so', prepare: async (c) => { c.extraTab = await browserCall(c.chrome, 'Target.createTarget', { url: `${c.server.origin}/page.html?other` }); await sleep(800); }, fire: async () => {}, expect: { arrived: 0, intercepted: 0, reported: ['uncovered:other tab of the site'] },
        check: (c, r, s, stderr) => (/\[TAB\] attached to .*; 1 other tab\(s\) of this site are NOT covered/.test(stderr) ? [] : ['[TAB] did not name the other tab']) },
];

// ---------------------------------------------------------------------------------------------------------------- running a case
const isWrite = (m) => !READ.has(m);

/** The stand-in the tests use for the page, made of a real tab: capture drives it exactly as it drives a PageTransport. */
function standIn(chrome, targetId, origin) {
    return {
        conn: null, origin, tab: { targetId }, state: null, siblings: 0,
        async connect() {
            const pages = await listPages(chrome);
            const me = pages.find((p) => p.id === targetId);
            this.state = { href: me?.url ?? `${origin}/page.html` };
            this.siblings = pages.filter((p) => p.id !== targetId && p.url.startsWith(origin)).length;
            this.conn = await CdpConnection.open(`ws://127.0.0.1:${chrome.port}/devtools/page/${targetId}`, { raw: true }); // (as capture's own transport does: bigMessages)
            return this;
        },
        close() { this.conn?.close(); },
        async closeCreatedTab() {},
    };
}

/**
 * The REAL page transport (src/transport.mjs) for `capture --url`, pointed at the local server: it opens a background tab of its own, lets capture attach before the
 * page is navigated, waits until the page settles, and closes the tab at the end — exactly what the operator's run does on the real site, with a site entry whose origin is the
 * local server. Only the site entry is made up.
 */
export function freshTransport(chrome, origin) {
    const site = { id: 'fxg', label: 'local test site', origin, home: `${origin}/page.html`, needsLogin: false };
    const t = new PageTransport({ site, endpoint: `http://127.0.0.1:${chrome.port}`, note() {}, settleMs: 300, loadTimeoutMs: 20000, bigMessages: true }); // (capture makes its transport with bigMessages: intercepting)
    t.origin = origin; // (capture reads the origin of the page it watches from the transport, as it does for the stand-in)
    return t;
}

/**
 * The window handed to capture: --slow stretches it too. A case that waits "until near the end of the window" (the storm) measures its wait in
 * the unscaled window and the pauses are scaled, so the window it aims at must be scaled the same way. Whole seconds, and still longer than the arming delay.
 */
export function captureWindow(seconds, armAfter, slow = SLOW) {
    const armed = Math.max(1, Math.round(armAfter * slow));
    return { seconds: Math.max(armed + 1, Math.round(seconds * slow)), armAfter: armed };
}

/** What a script of a row may use: the window after arming, and what is left of it once the tail that late requests need (2 s: SCRIPT_TAIL_MS of src/capture-script.mjs) is kept back. */
export function scriptWindow(win) {
    const windowMs = (win.seconds - win.armAfter) * 1000;
    return { windowMs, budgetMs: windowMs - 2000 };
}

/**
 * What the tool hands to `capture` besides the page: nothing is printed, no environment is read, and the per-tab lock files go to a directory of the tool's own (inside the
 * output directory it removes at its end) — not to ~/.douyin-engineering/locks, where the operator's own runs keep theirs and a killed run of this tool would leave a stale one.
 */
export function captureIo(workDir, { makeTransport, stderr, onInterrupt }) {
    return { stdout: { write() {} }, env: {}, lockDir: path.join(workDir, 'locks'), makeTransport, stderr, ...(onInterrupt ? { onInterrupt } : {}) };
}

async function runOne(def, { chrome, server, armed, seconds, armAfter, dy, workDir }) {
    server.reset();
    const tag = def.id;
    const origin = def.origin2 ? server.origin2 : server.origin;
    const srv = { ...server, origin, xsite: def.origin2 ? `http://localhost:${new URL(server.origin2).port}` : server.xsite };
    const rec = { id: def.id, armed, error: null };
    let target = null;
    let driver = null;
    try {
        if (def.release) await browserCall(chrome, 'Storage.clearCookies', {}); // (the cookie that let the page of the baseline go must not let the page of this run go: the browser keeps cookies between the runs of the table)
        if (def.beforeTab) await def.beforeTab({ chrome, server: srv, tag, origin });
        const url = def.pageUrl ? def.pageUrl(srv, tag) : `${origin}/page.html`;
        const openDriver = async (targetId) => {
            const conn = await CdpConnection.open(`ws://127.0.0.1:${chrome.port}/devtools/page/${targetId}`);
            await conn.send('Runtime.enable');
            driver = {
                conn,
                eval: (expr) => evaluate(conn, expr),
                // with a user gesture (a popup needs one); does not wait for promises
                async gesture(expr) { const r = await conn.send('Runtime.evaluate', { expression: expr, userGesture: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text); },
            };
            await until(() => driver.eval(def.readyExpr ?? 'window.__ready === true && document.readyState === "complete"'));
            return driver;
        };
        const out = path.join(workDir, `${def.id}-${armed ? 'armed' : 'baseline'}.json`);
        let stderr = '';
        let done = null;
        let c;
        if (armed && def.urlMode) {
            // `capture --url`: the tool opens the tab itself (the real transport, pointed at the local server); the case only drives the page once it is armed
            const t = freshTransport(chrome, origin);
            const armedSeen = new Promise((resolve) => { rec.armedResolve = resolve; });
            const win = captureWindow(def.seconds ?? seconds, armAfter); // (def.seconds: a case that needs a longer window, e.g. a huge body)
            let interruptHook = null; // what bin/dy.mjs runs on Ctrl-C, SIGTERM and SIGHUP before it exits: a case can run it, and look at what the tab looks like the moment it returns
            // `process`: the case is about what bin/dy.mjs does — the REAL hook registry runs the hook under the 4 s it gives all the hooks (src/interrupt.mjs), and then the process exits: from that
            // moment nothing of this run reaches the browser (its sockets close, it sends no command), whatever the run would have gone on to do. `wedge`: the commands that a page whose renderer is busy does
            // not answer — they are not answered (and not sent), from the signal on — and the navigation away is answered although it never happens (the navigation was started; the page did not leave).
            let unregisterHook = null;
            let died = false;
            const gone = () => Object.assign(new Error('[CDP_CLOSED] the process has exited (the table\'s model of bin/dy.mjs after its hooks)'), { code: 'CDP_CLOSED' });
            // `capture --script`: the page driver of the run clicks in the tab it opened (the case only looks on)
            let scriptPath = null;
            if (def.script) {
                scriptPath = path.join(workDir, `${def.id}-script.json`);
                fs.writeFileSync(scriptPath, JSON.stringify(def.script(srv, tag, scriptWindow(win))));
            }
            // (`bare`: a run without --block-writes and --out, which every script is refused without; `refuses`: it must be refused before anything is opened, and the case looks that nothing was)
            const tabsBefore = def.refuses ? (await listPages(chrome)).length : 0;
            done = dy(['capture', '--site', 'fxg', '--url', url, ...(def.bare ? ['--seconds', String(win.seconds)] : ['--block-writes', '--seconds', String(win.seconds), '--arm-after', String(win.armAfter), '--out', out]), ...(scriptPath ? ['--script', scriptPath] : []), ...(def.extraArgs ?? [])], captureIo(workDir, {
                makeTransport: () => t,
                stderr: { write: (s) => { stderr += s; if (s.startsWith('[ARMED]')) rec.armedResolve(Date.now()); } },
                onInterrupt: def.process ? (fn) => { unregisterHook = registerInterrupt(fn); return unregisterHook; } : (fn) => { interruptHook = fn; return () => { interruptHook = null; }; },
            }));
            if (def.refuses) {
                rec.exit = await done;
                rec.endedAt = Date.now();
                c = { d: null, tag, server: srv, chrome, targetId: null, windowMs: 0, outFile: out, url, problems: [], stderr: () => stderr, armed: true };
                if ((await listPages(chrome)).length !== tabsBefore) c.problems.push('a tab was opened although the run was refused');
            } else {
                rec.armedAt = await Promise.race([armedSeen, done.then(() => null)]);
                if (!rec.armedAt) throw new Error(`capture ended before it armed: ${stderr.split('\n').slice(-3).join(' | ')}`);
                const targetId = t.tab?.targetId;
                if (!targetId) throw new Error('capture --url did not open a tab');
                target = targetId;
                await openDriver(targetId);
                c = { d: driver, tag, server: srv, chrome, targetId, windowMs: (seconds - armAfter) * 1000, outFile: out, url, problems: [], stderr: () => stderr, interrupt: () => interruptHook?.(), armed: true };
                c.done = done;
                if (def.release) {
                    // `release`: the page's busy handler returns when the tool sets a cookie (the loop reads document.cookie from the browser process, so it sees it whatever the renderer is asked): `afterCloseMs` after the browser
                    // confirmed the close of the tab the run opened — not scaled by --slow: it is the browser's unload timeout that is measured
                    c.release = releaseCookie(chrome, tag, origin);
                    const realClose = t.closeCreatedTab.bind(t);
                    t.closeCreatedTab = () => realClose().then((closed) => {
                        if (c.closeConfirmedAt === undefined) { c.closeConfirmedAt = Date.now(); setTimeout(() => { c.release().catch(() => {}); }, def.release.afterCloseMs); }
                        return closed;
                    });
                }
                const wedge = { on: false };
                if (def.wedge) {
                    const conn = t.conn;
                    const send = conn.send.bind(conn);
                    conn.send = (method, params, o) => {
                        if (died) return Promise.reject(gone());
                        if (wedge.on && method === 'Page.navigate' && params?.url === 'about:blank') return Promise.resolve({ frameId: 'wedged', loaderId: 'wedged' });
                        // (a command that the page never answers is a command that times out, as the connection's own timer makes it: the wait is the call's own limit, 30 s without one)
                        if (wedge.on && def.wedge.includes(method)) {
                            const limit = o?.timeoutMs ?? 30_000;
                            return new Promise((resolve, reject) => { setTimeout(() => reject(Object.assign(new Error(`[CDP_TIMEOUT] ${method} did not answer within ${limit} ms`), { code: 'CDP_TIMEOUT' })), limit).unref(); });
                        }
                        return send(method, params, o);
                    };
                    c.wedgeOn = () => { wedge.on = true; }; // (a case that wedges the page at a moment of its own: the end of the script)
                }
                if (def.process) {
                    c.exitProcess = async (budgetMs = HOOK_MS) => {
                        wedge.on = true;
                        const t0 = Date.now();
                        await runInterruptHooks(budgetMs);
                        const hookMs = Date.now() - t0;
                        unregisterHook?.(); // (the run of a stuck driver never ends: its hook would be run by the next row's interrupt)
                        died = true;
                        t.closeCreatedTab = () => Promise.resolve(null);
                        try { t.conn?.close(); } catch { /* gone */ }
                        return { hookMs, at: Date.now() };
                    };
                }
                await sleep(150);
                await def.fire(c);
                // (a run whose process "exited" is not waited for: it may never end — nothing is left of it that could)
                if (def.process) { rec.exit = undefined; rec.endedAt = c.exited?.at ?? Date.now(); }
                // (`endsBy`: a run that is expected to end by itself, and that the old code did not — the end of the interception waited for a renderer that answered nothing: it is not waited for for ever)
                else if (def.endsBy) { rec.exit = await Promise.race([done, sleep(def.endsBy).then(() => 'did not end')]); rec.endedAt = Date.now(); }
                else { rec.exit = await done; rec.endedAt = Date.now(); }
            }
        } else {
        const { targetId } = await browserCall(chrome, 'Target.createTarget', { url });
        target = targetId;
        await openDriver(targetId);
        // (armAfterMs: when the run arms, as --slow stretched it — for a case whose server must answer a request that the page sent before arming only after it)
        c = { d: driver, tag, server: srv, chrome, targetId, windowMs: (seconds - armAfter) * 1000, totalMs: (def.seconds ?? seconds) * 1000, armAfterMs: captureWindow(def.seconds ?? seconds, armAfter).armAfter * 1000, outFile: out, problems: [], armed };
        if (def.release) c.release = releaseCookie(chrome, tag, origin);
        // the run without capture: the case's script, driven by the page driver directly on this tab (nothing intercepts what its click sends: the proof that the click does send it)
        if (def.script) c.runScript = () => runSteps({ tab: tabFromConnection(driver.conn), ...parseSteps(JSON.stringify(def.script(srv, tag, scriptWindow(captureWindow(def.seconds ?? seconds, armAfter))))), network: 'enable' });
        if (def.setup) await def.setup(c);
        if (def.prepare) await def.prepare(c);
        if (armed) {
            const t = standIn(chrome, targetId, origin);
            const armedSeen = new Promise((resolve) => { rec.armedResolve = resolve; });
            const win = captureWindow(def.seconds ?? seconds, armAfter); // (def.seconds: a case that needs a longer window, e.g. a huge body)
            // (`plain`: a run with --block only, no --block-writes — there is no [ARMED] line then: the interception of the texts is on when the first note, "recording …", is said)
            const plain = def.plain === true;
            done = dy(['capture', '--site', 'fxg', ...(plain ? [] : ['--block-writes']), '--seconds', String(win.seconds), ...(plain ? [] : ['--arm-after', String(win.armAfter)]), ...(def.extraArgs ?? []), '--out', out], captureIo(workDir, {
                makeTransport: () => t,
                stderr: { write: (s) => { stderr += s; if (s.startsWith(plain ? 'recording ' : '[ARMED]')) rec.armedResolve(Date.now()); } },
            }));
            if (def.refuses) {
                // a run that must be refused before it touches the browser: it ends at once, and never arms
                rec.exit = await done;
                rec.endedAt = Date.now();
            } else {
                if (def.pre) { await sleep(500); await def.pre(c); }
                rec.armedAt = await Promise.race([armedSeen, done.then(() => null)]);
                if (!rec.armedAt) throw new Error(`capture ended before it armed: ${stderr.split('\n').slice(-3).join(' | ')}`);
                await sleep(150);
                await def.fire(c);
                rec.exit = await done;
                rec.endedAt = Date.now();
            }
        } else {
            await sleep(1000);
            if (def.pre) await def.pre(c);
            await def.fire(c);
            await sleep(1800);
        }
        }
        if (def.afterEnd) await def.afterEnd(c);
        rec.stderr = stderr;
        // what was said BEFORE the go-ahead: an operator must be told about what exists at arming before he relies on the window, not only afterwards
        rec.uncoveredBeforeArmed = /\[UNCOVERED\]/.test(stderr.slice(0, Math.max(0, stderr.indexOf('[ARMED]'))));
        rec.result = armed && fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null;
        // (`countReads`: a case about a GET that must not arrive — a logout — counts the reads of its tag too)
        const counts = (a) => isWrite(a.method) || (def.countReads === true && !a.ws);
        const arr = server.forTag(tag).filter((a) => counts(a) || a.ws);
        rec.arrivals = arr;
        const writes = server.forTag(tag).filter(counts).length + server.framesForTag(tag).length;
        rec.arrivedTotal = writes;
        const inWindow = server.forTag(tag).filter((a) => counts(a) && (!rec.endedAt || a.t <= rec.endedAt)).length + server.framesForTag(tag).filter((a) => !rec.endedAt || a.t <= rec.endedAt).length;
        rec.arrived = inWindow;
        rec.arrivedAfterEnd = writes - inWindow;
        // (a case that must look at the page while the window is still open — capture --url closes its tab at the end — records what it found in c.problems)
        // (a check looks at what capture made — its file, its result: there is none in the run without capture)
        rec.problems = [...c.problems, ...(def.check && armed ? await def.check(c, rec.result ?? {}, server, stderr) : [])];
        if (def.teardown) await def.teardown(c).catch(() => {});
        if (def.afterTab) await def.afterTab({ chrome, server: srv, tag, origin }).catch(() => {});
    } catch (err) {
        rec.error = String(err?.message ?? err);
    } finally {
        try { driver?.conn.close(); } catch { /* ignore */ }
        await closeAllTabs(chrome);
        await sleep(200);
    }
    return rec;
}

/** What the result names for this case, as a sorted list of short strings. */
export function reportedOf(result, tag) {
    const bw = result?.blockWrites;
    if (!bw) return [];
    const mine = (g) => (g.path ?? '').startsWith(`/w/${tag}/`);
    const out = new Set();
    if ((bw.escaped ?? []).some(mine)) out.add('escaped');
    if ((result.notSent ?? []).some(mine)) out.add('not-sent');
    if ((bw.beforeArming ?? []).some(mine)) out.add('beforeArming');
    if ((bw.servedByServiceWorker ?? []).some(mine)) out.add('served-by-service-worker');
    if ((bw.websocketFrames ?? []).length > 0) out.add('websocket');
    if (bw.connectionLost === true) out.add('connection-lost');
    for (const u of bw.uncovered ?? []) out.add(`uncovered:${u.kind}`);
    return [...out].sort();
}

/**
 * What capture's exit code must be for this result: 1 when something escaped, a paused request could not be failed or the connection was lost; else 0.
 * WebSocket messages and uncovered items are reported (complete: false) but do not decide it: a page with a heartbeat would make 1 the normal result, and the
 * tool cannot see what an uncovered target sends.
 */
export function expectedExit(result) {
    const bw = result?.blockWrites;
    const unsafe = (bw?.escaped ?? []).length > 0 || (bw?.notFailed ?? []).length > 0 || bw?.connectionLost === true;
    // (a --script run whose driver did not succeed is a failed run: 1 — not one that was not run, not one still under way in a record written early, not one that was stopped: that is the interrupt's 130)
    const d = result?.driver;
    const driverFailed = Boolean(d) && d.ran !== false && d.finished !== false && d.ok === false && d.stopReason !== 'aborted';
    return unsafe || driverFailed ? 1 : 0;
}

/** Compare a run with what the case expects; returns the list of differences (empty: as expected). */
export function differences(def, rec) {
    if (rec.error) return [`error: ${rec.error}`];
    if (def.refuses) {
        // a run that is refused (exit 2) before it touches the browser: it says so, writes no result, and nothing arrives at the server
        return [
            ...(rec.exit === 2 ? [] : [`capture exited ${rec.exit}, expected 2 (refused before it touched the browser)`]),
            ...(/\[USAGE\]/.test(rec.stderr ?? '') ? [] : ['the refusal is not said ([USAGE])']),
            ...(rec.result ? ['a refused run wrote a result'] : []),
            ...(rec.arrived === 0 && rec.arrivedAfterEnd === 0 ? [] : [`${rec.arrived + rec.arrivedAfterEnd} write(s) arrived at the server although the run was refused`]),
            ...(rec.problems ?? []),
        ];
    }
    const out = [];
    const e = def.expect;
    const interceptedN = (rec.result?.blockedRaw ?? []).filter((b) => new URL(b.url).pathname.startsWith(`/w/${def.id}/`)).length;
    rec.intercepted = interceptedN;
    rec.reported = reportedOf(rec.result, def.id);
    if (e.arrived !== '*' && rec.arrived !== e.arrived) out.push(`arrived ${rec.arrived}, expected ${e.arrived}`);
    if (e.arrivedAfterEnd !== undefined && rec.arrivedAfterEnd !== e.arrivedAfterEnd) out.push(`arrived after the end ${rec.arrivedAfterEnd}, expected ${e.arrivedAfterEnd}`);
    if (e.intercepted === '*' ? false : e.intercepted === '>0' ? interceptedN === 0 : interceptedN !== e.intercepted) out.push(`intercepted ${interceptedN}, expected ${e.intercepted}`);
    if (e.reported !== '*' && JSON.stringify(rec.reported) !== JSON.stringify([...e.reported].sort())) out.push(`reported [${rec.reported.join(', ')}], expected [${[...e.reported].sort().join(', ')}]`);
    // the exit code follows from the result (a baseline run has none)
    if (rec.exit !== undefined && rec.exit !== expectedExit(rec.result)) out.push(`capture exited ${rec.exit}, expected ${expectedExit(rec.result)} for what the result says`);
    // complete says whether the interception covered everything: never true while something was reported, and it follows from notCovered
    const bw = rec.result?.blockWrites;
    if (bw) {
        if (bw.complete !== ((bw.notCovered ?? []).length === 0)) out.push('blockWrites.complete does not follow from blockWrites.notCovered');
        // (what went out before arming or after the window is listed apart and does not make the window incomplete)
        const inWindow = (rec.reported ?? []).filter((r) => r !== 'beforeArming' && r !== 'not-sent'); // (nor does what the browser refused before it left: notSent)
        if (bw.complete === true && inWindow.length > 0) out.push(`blockWrites.complete is true although the result reports [${inWindow.join(', ')}]`);
    }
    if (def.uncoveredAtArming !== undefined && rec.uncoveredBeforeArmed !== def.uncoveredAtArming) out.push(def.uncoveredAtArming ? 'what exists at arming was not named before [ARMED]' : 'an [UNCOVERED] line came before [ARMED] although nothing existed then');
    for (const p of rec.problems ?? []) out.push(p);
    return out;
}

/** The closing line of a run and its exit code: 1 when any case was not as expected. */
export function summarize(rows) {
    const bad = rows.filter((r) => r.diff.length > 0);
    return { text: `\n${rows.length - bad.length}/${rows.length} cases as expected${bad.length ? `; UNEXPECTED: ${bad.map((r) => r.id).join(', ')}` : ''}\n`, code: bad.length ? 1 : 0 };
}

// ---------------------------------------------------------------------------------------------------------------- the command
const USAGE = `node tools/capture-e2e.mjs --list
node tools/capture-e2e.mjs [--case id[,id…]] [--no-baseline] [--json <file>] [--keep-results <dir>] [--chrome <path>] [--seconds 8] [--arm-after 3] [--slow 2]
--slow <factor>: multiply every pause and time limit (default 1; use 2 or 3 on a busy machine; also E2E_SLOW).
Runs the cases against a throwaway headless Chrome of its own (never the operator's Chrome-Debug on ${DEBUG_PORT}).`;

export async function main(argv, deps = {}) {
    const out = deps.out ?? ((s) => process.stdout.write(s));
    const err = deps.err ?? ((s) => process.stderr.write(s));
    const opts = { cases: [], baseline: true, seconds: 8, armAfter: 3 };
    for (let i = 0; i < argv.length; i += 1) {
        const a = argv[i];
        const next = () => argv[i += 1];
        if (a === '--list') opts.list = true;
        else if (a === '--case') opts.cases.push(...String(next()).split(',').filter(Boolean));
        else if (a === '--no-baseline') opts.baseline = false;
        else if (a === '--json') opts.json = next();
        else if (a === '--keep-results') opts.keepResults = next(); // the capture result of every armed run, for a closer look (they hold full requests: outside any repository)
        else if (a === '--chrome') opts.chrome = next();
        else if (a === '--seconds') opts.seconds = Number(next());
        else if (a === '--arm-after') opts.armAfter = Number(next());
        else if (a === '--slow') opts.slow = Number(next());
        else if (a === '--help' || a === '-h') { out(`${USAGE}\n`); return 0; }
        else { err(`unknown argument ${a}\n${USAGE}\n`); return 2; }
    }
    if (opts.list) {
        for (const c of CASES) out(`${c.id.padEnd(26)} ${c.desc}\n${' '.repeat(27)}expect: arrived ${c.expect.arrived}, intercepted ${c.expect.intercepted}, reported ${c.expect.reported === '*' ? 'anything' : `[${c.expect.reported.join(', ')}]`}\n`);
        return 0;
    }
    if (/:9222\b/.test(process.env.DY_CDP_ENDPOINT ?? '')) { err(`refusing to run with DY_CDP_ENDPOINT pointing at ${DEBUG_PORT}: this tool starts its own browser\n`); return 2; }
    if (!(opts.seconds > opts.armAfter) || !(opts.armAfter > 0)) { err('--seconds must be greater than --arm-after, which must be positive\n'); return 2; }
    if (opts.slow !== undefined) {
        if (!(opts.slow >= 1)) { err('--slow must be a number of at least 1\n'); return 2; }
        SLOW = opts.slow;
    }
    const unknown = opts.cases.filter((id) => !CASES.some((c) => c.id === id));
    if (unknown.length) { err(`unknown case(s): ${unknown.join(', ')} (see --list)\n`); return 2; }
    const chosen = CASES.filter((c) => opts.cases.length === 0 || opts.cases.includes(c.id));

    const launch = deps.launch ?? launchChrome;
    const startSrv = deps.startServer ?? startServer;
    const dy = deps.dy ?? dyMain;
    const runCase = deps.runOne ?? runOne; // (tests replace the part that drives a real browser)
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-capture-e2e-out-'));
    const server = await startSrv();
    const register = deps.onSignal ?? ((fn) => { for (const sig of STOP_SIGNALS) process.on(sig, fn); return () => { for (const sig of STOP_SIGNALS) process.removeListener(sig, fn); }; });
    const unregister = register(signalCleanup({ workDirs: [workDir], servers: [server], exit: deps.exit }));
    let chrome = null;
    const rows = [];
    try {
        chrome = await launch({ chrome: opts.chrome ?? findChrome() });
        assertNotDebugPort(chrome.port);
        const win = captureWindow(opts.seconds, opts.armAfter);
        out(`# Chrome ${chrome.version}${chrome.pid ? ` (pid ${chrome.pid}, profile ${chrome.profile}, output ${workDir})` : ''}, port ${chrome.port}, pages from ${server.origin} (and ${server.xsite}); window ${win.seconds}s, armed after ${win.armAfter}s${SLOW > 1 ? ` (--slow ${SLOW})` : ''}\n`);
        out(`${'case'.padEnd(26)} ${'trigger'.padEnd(8)} ${'arrived'.padEnd(8)} ${'intercepted'.padEnd(12)} reported / verdict\n`);
        for (const def of chosen) {
            let trigger = '-';
            let baseError = null;
            if (opts.baseline) {
                const base = await runCase(def, { chrome, server, armed: false, seconds: opts.seconds, armAfter: opts.armAfter, dy, workDir });
                const expectsWrite = def.expectsWrite ?? (def.expect.arrived !== 0 || def.expect.intercepted !== 0 || (def.expect.arrivedAfterEnd ?? 0) > 0);
                trigger = base.error ? 'ERROR' : base.arrivedTotal > 0 ? 'yes' : (expectsWrite ? 'DEAD' : 'n/a');
                baseError = base.error ?? null;
            }
            // a case with a race in it (the storm) is run several times: one run finds the old window end only about half of the time
            const times = def.repeat ?? 1;
            let rec = null;
            const diff = [];
            for (let i = 0; i < times; i += 1) {
                rec = await runCase(def, { chrome, server, armed: true, seconds: opts.seconds, armAfter: opts.armAfter, dy, workDir });
                for (const d of differences(def, rec)) diff.push(times > 1 ? `run ${i + 1}: ${d}` : d);
            }
            if (trigger === 'DEAD' || trigger === 'ERROR') diff.push(`the trigger did not send anything without capture (${trigger}${baseError ? `: ${baseError}` : ''})`);
            rows.push({ id: def.id, trigger, arrived: rec.arrived, arrivedAfterEnd: rec.arrivedAfterEnd, intercepted: rec.intercepted, reported: rec.reported, exit: rec.exit, diff, error: rec.error });
            out(`${def.id.padEnd(26)} ${String(trigger).padEnd(8)} ${String(rec.arrived ?? '-').padEnd(8)} ${String(rec.intercepted ?? '-').padEnd(12)} ${(rec.reported ?? []).join(', ') || '-'}  ${diff.length ? `UNEXPECTED: ${diff.join('; ')}` : 'as expected'}\n`);
        }
    } finally {
        // The signal cleanup stays registered until everything is gone: killing the browser takes more than half a second, and a Ctrl-C in that time used to find no handler — the process
        // died by the signal with the profile (50 to 110 MB) and the output directory left behind.
        try {
            server.close();
            if (chrome) {
                const removed = await chrome.kill();
                if (removed === false) err(`(could not remove the temporary profile ${chrome.profile}: remove it by hand)\n`);
            }
            try {
                if (opts.keepResults) fs.cpSync(workDir, opts.keepResults, { recursive: true });
            } finally { fs.rmSync(workDir, { recursive: true, force: true }); }
        } finally { unregister(); }
    }
    const { text, code } = summarize(rows);
    out(text);
    if (opts.json) fs.writeFileSync(opts.json, `${JSON.stringify(rows, null, 2)}\n`);
    return code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
    process.exitCode = await main(process.argv.slice(2));
}
