import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CASES, assertNotDebugPort, captureIo, captureWindow, differences, expectedExit, findChrome, launchChrome, main, pause, removeDir, reportedOf, setSlow, signalCleanup, startServer, summarize } from '../tools/capture-e2e.mjs';

// tools/capture-e2e.mjs runs capture against a real throwaway Chrome. It is not part of this suite (it needs a Chrome and takes minutes), but its
// case table, its guards and its local server are: none of these tests starts a browser.
const TOOL = path.resolve(import.meta.dirname, '../tools/capture-e2e.mjs');
const REQUIRED_CLASSES = ['fetch-post', 'xhr-put', 'beacon', 'fetch-keepalive', 'form-post', 'form-post-307', 'iframe-same-origin', 'iframe-cross-site', 'iframe-cross-site-late',
    'iframe-sandboxed', 'worker-dedicated', 'service-worker-running', 'service-worker-own', 'service-worker-idle', 'shared-worker', 'popup', 'websocket', 'websocket-preopened', 'csp-report', 'pre-arm',
    'post-window', 'read-passes', 'binary-body', 'storm-window-end', 'second-tab',
    // the classes of the first review's 52-case matrix that the first e2e table dropped
    'a-ping', 'xhr-sync', 'preflight-cross-origin', 'no-cors-post', 'form-blank', 'form-data-blob', 'body-6mb', 'blob-16mib', 'reload-still-blocked', 'navigate-cross-site-still-blocked',
    // round 3: the classes of the third review (C-01 .. C-07, R-02, R-04, R-06) with their honestly encoded outcomes
    // capture --url through the real page transport
    'url-mode-fetch-post', 'url-mode-pre-arm-tracking', 'url-mode-xsite-frame-late', 'url-mode-form-post', 'url-mode-service-worker', 'url-mode-service-worker-own', 'url-mode-shared-worker',
    'service-worker-twice', 'service-worker-nav-started', 'service-worker-nav-own', 'service-worker-in-frame', 'service-worker-worker', 'service-worker-nav-worker', 'shared-worker-xsite', 'popup-closed', 'popup-noopener', 'popup-noopener-closed', 'iframe-removed', 'websocket-worker', 'blob-24mib', 'string-56mib', 'string-96mib', 'string-120mib-held', 'worker-nested', 'file-input-multipart', 'credential-canary',
    // round 5: a worker that lives only inside the window (F1 of the safety review) — the holder is a same-origin iframe, the page itself, a cross-site iframe; and the control for another site's worker
    'shared-worker-transient', 'shared-worker-navigate', 'shared-worker-navigate-xsite', 'shared-worker-navigate-blank', 'shared-worker-xsite-transient', 'shared-worker-other-site', 'sw-installed-after-arming', 'sw-transient',
    // an interrupted capture --url: the tab the run opened is closed before the hook returns (F2 of the safety review)
    'url-mode-interrupt-retry',
    // --reload with --block-writes: the reload would re-send the form POST a tab shows the result of (F3 of the safety review)
    'reload-post-result',
    // R1 of the second review: a worker of the same SITE as the page and another origin, of a frame nested in such a frame, of a page the tab navigated to
    'shared-worker-same-site-transient', 'shared-worker-same-site-lingering', 'shared-worker-same-site-at-arming', 'shared-worker-xsite-in-same-site', 'shared-worker-xsite-in-same-site-transient', 'shared-worker-after-navigation-xsite', 'shared-worker-after-navigation-same-site',
    // R2 of the second review: the tab a --url run opened is left under the interception before it is closed
    'url-mode-close-unload', 'url-mode-interrupt-unload', 'url-mode-end-retry', 'url-mode-leave-beforeunload', 'url-mode-leave-xsite-frame', 'url-mode-leave-same-frame', 'url-mode-leave-fetch-later', 'fetch-later',
    // QP-E01 (VALIDATION 28): a request whose CORS preflight does not succeed is neither paused nor sent (notSent); one the page started before arming and the browser sent while armed is not paused
    'preflight-refused', 'preflight-header-refused', 'preflight-unreachable', 'preflight-given-up', 'preflight-across-arming', 'redirect-across-arming',
    // the four signals of notSent (a preflight redirected, one reported in a frame's or a worker's session) and the preflight of a --block match, which the text fails (the run says it did)
    'preflight-redirected', 'iframe-preflight-refused', 'worker-preflight-refused', 'iframe-worker-preflight-refused', 'worker-preflight-ok', 'block-preflight-failed', 'block-preflight-late', 'block-plain-preflight-late',
    // the second review: a dedicated worker's sending is reported in its frame's session (a request started before arming and sent while armed), with the frame's own row as the control
    'worker-preflight-across-arming', 'iframe-preflight-across-arming',
    // the same investigation: a dedicated worker's own requests need the bypass of service workers in its own session, and its requests are part of the accounting
    'service-worker-worker-first', 'url-mode-service-worker-worker', 'worker-redirect-across-arming'];
const never = (what) => () => { throw new Error(`${what} must not be called`); };

test('the case table is well formed: unique kebab-case ids, a description, a trigger, a complete expectation, and every class the review found is there', () => {
    const ids = CASES.map((c) => c.id);
    assert.deepEqual([...new Set(ids)], ids, 'unique ids');
    assert.ok(CASES.length >= 40 && CASES.length <= 130, `about a hundred cases (${CASES.length})`);
    for (const c of CASES) {
        assert.match(c.id, /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/, c.id);
        assert.ok(typeof c.desc === 'string' && c.desc.length >= 10, `${c.id}: a description`);
        assert.equal(typeof c.fire, 'function', `${c.id}: a trigger`);
        for (const hook of ['setup', 'prepare', 'pre', 'afterEnd', 'teardown', 'check', 'beforeTab', 'afterTab']) if (c[hook] !== undefined) assert.equal(typeof c[hook], 'function', `${c.id}.${hook}`);
        const e = c.expect;
        assert.ok(e && (e.arrived === '*' || Number.isInteger(e.arrived)), `${c.id}: expect.arrived`);
        assert.ok(e.intercepted === '>0' || e.intercepted === '*' || Number.isInteger(e.intercepted), `${c.id}: expect.intercepted`);
        assert.ok(e.reported === '*' || (Array.isArray(e.reported) && e.reported.every((r) => /^(escaped|beforeArming|not-sent|websocket|served-by-service-worker|uncovered:.+)$/.test(r))), `${c.id}: expect.reported`);
        if (c.pageUrl && !c.urlMode) assert.ok(c.readyExpr, `${c.id}: a page that does not load cases.js needs its own readiness test`);
        if (c.urlMode) for (const hook of ['setup', 'prepare', 'pre']) assert.equal(c[hook], undefined, `${c.id}: with --url the tab does not exist before capture opens it (no ${hook})`);
    }
    for (const id of REQUIRED_CLASSES) assert.ok(ids.includes(id), `class ${id} is covered`);
    // what a class means for a write is stated, not implied: a case that expects a leak says what is reported about it
    // (a row that counts reads — `countReads`, the --script rows about a GET that says logout — is about what no run reports: a GET is no write. The row that measures the limit of the logout guard,
    // an image loaded from such an address, is the one of them that arrives: it says so in its description and in `dy capture --help`.)
    for (const c of CASES.filter((x) => x.expect.arrived === 1 && x.expect.intercepted === 0 && x.id !== 'pre-arm' && x.countReads !== true)) assert.ok(c.expect.reported.length > 0, `${c.id}: a write that leaves is reported`);
    // no service worker is claimed: every case with a worker names it, and no case expects a request to be "served by" one any more (the page bypasses the worker while armed)
    for (const c of CASES.filter((x) => x.id.startsWith('service-worker'))) assert.ok(c.expect.reported.some((r) => r.startsWith('uncovered:service worker')), `${c.id}: the worker is named`);
    assert.equal(CASES.some((c) => Array.isArray(c.expect.reported) && c.expect.reported.includes('served-by-service-worker')), false);
    // what exists at arming must be named before the go-ahead — the cases that depend on it say so
    for (const id of ['shared-worker', 'shared-worker-xsite', 'service-worker-running', 'service-worker-idle', 'service-worker-in-frame', 'service-worker-worker', 'websocket', 'websocket-worker']) assert.equal(CASES.find((c) => c.id === id).uncoveredAtArming, true, id);
    for (const id of ['popup', 'popup-closed', 'popup-noopener', 'popup-noopener-closed']) assert.equal(CASES.find((c) => c.id === id).uncoveredAtArming, false, id);
});

test('the service worker rows check what the run must say — the worker is let run and what it sends is listed as escaped (install and activate), the worker is named, the run is not complete', () => {
    const esc = (path, via = ['service_worker']) => ({ method: 'POST', host: 'h', path, via, count: 1 });
    const result = (over = {}) => ({ blockWrites: { complete: false, uncovered: [{ kind: 'service worker of the site' }], escaped: [esc('/w/t/sw-install'), esc('/w/t/sw-activate')], ...over } });
    const after = CASES.find((x) => x.id === 'sw-installed-after-arming');
    assert.deepEqual(after.expect, { arrived: 2, intercepted: 0, reported: ['escaped', 'uncovered:service worker of the site'] });
    assert.deepEqual(after.check({}, result()), []);
    assert.match(after.check({}, result({ escaped: [esc('/w/t/sw-install')] }))[0], /not both listed as escaped \(\/w\/t\/sw-install\)/);
    assert.match(after.check({}, result({ escaped: [esc('/w/t/sw-install', ['page']), esc('/w/t/sw-activate', ['page'])] }))[0], /not both listed as escaped \(none\)/);
    assert.deepEqual(after.check({}, result({ complete: true })), ['the run says it is complete']);
    const transient = CASES.find((x) => x.id === 'sw-transient');
    assert.deepEqual(transient.check({}, result()), []);
    assert.deepEqual(transient.check({}, result({ uncovered: [{ kind: 'service worker of the site (already gone)' }] })), []);
    assert.match(transient.check({}, result({ uncovered: [{ kind: 'shared worker of the site' }] }))[0], /the service worker was not named: \[shared worker of the site\]/);
    assert.deepEqual(transient.check({}, result({ escaped: [] })), ['what the worker sent is not listed as escaped']);
    assert.match(transient.check({}, result({ complete: true }))[0], /the service worker was not named/);
});

test('records F11: the iframe-removed row does not pin what Chrome did as the frame went (it differs from run to run); it pins what the tool must say — the removal is named, and nothing the result calls intercepted arrived', () => {
    const def = CASES.find((x) => x.id === 'iframe-removed');
    assert.equal(def.expect.arrived, '*');
    const c = { tag: 'iframe-removed' };
    const server = (...paths) => ({ forTag: () => paths.map((path) => ({ path })) });
    const named = { blockWrites: { uncovered: [{ kind: 'frame closed while armed' }] }, blockedRaw: [
        { url: 'http://h/w/iframe-removed/pagehide-beacon', answered: true }, { url: 'http://h/w/iframe-removed/pagehide-fetch', answered: false }] };
    // (both arrived: one was confirmed failed — it must not have arrived)
    assert.deepEqual(def.check(c, named, server('/w/iframe-removed/pagehide-fetch')), [], 'the one that was not confirmed may arrive');
    assert.deepEqual(def.check(c, named, server()), [], 'and so may none');
    assert.deepEqual(def.check(c, named, server('/w/iframe-removed/pagehide-beacon')), ['1 request(s) the result calls intercepted reached the server']);
    assert.deepEqual(def.check(c, { ...named, blockWrites: { uncovered: [] } }, server()), ['the removal of the frame was not named']);
});

test('the preflight rows pin the four signals: refused, failed, redirected, a frame\'s and a worker\'s are notSent with a reason; the header-refused and given-up rows are MEASURED LIMITS that stay escaped; the --block rows want the preflight failed by the text and the request notSent with that reason; the across-arming rows want a worker\'s and a frame\'s request, started before arming and sent while armed, escaped', () => {
    const row = (id) => CASES.find((x) => x.id === id);
    const notSent = (id, path, why, via = ['page']) => ({ notSent: [{ path: `/w/${id}/${path}`, why: [why], via }] });
    // notSent rows
    assert.deepEqual(row('preflight-redirected').expect, { arrived: 0, intercepted: 0, reported: ['not-sent'] });
    assert.deepEqual(row('preflight-redirected').check({ tag: 'preflight-redirected' }, notSent('preflight-redirected', 'predir/list', 'its CORS preflight failed (net::ERR_INVALID_REDIRECT)')), []);
    assert.match(row('preflight-redirected').check({ tag: 'preflight-redirected' }, notSent('preflight-redirected', 'predir/list', 'its CORS preflight was refused (PreflightDisallowedRedirect)'))[0], /not in notSent as failed/);
    for (const id of ['iframe-preflight-refused', 'worker-preflight-refused', 'iframe-worker-preflight-refused']) {
        const via = id === 'iframe-preflight-refused' ? ['iframe'] : ['worker'];
        assert.deepEqual(row(id).expect, { arrived: 0, intercepted: 0, reported: ['not-sent'] }, id);
        assert.deepEqual(row(id).check({ tag: id }, notSent(id, 'nocors/list', 'its CORS preflight was refused (PreflightMissingAllowOriginHeader)', via)), [], id);
        assert.equal(row(id).check({ tag: id }, notSent(id, 'nocors/list', 'its CORS preflight was refused (PreflightMissingAllowOriginHeader)', ['page'])).length, 1, `${id}: named as the frame\'s / the worker\'s`);
    }
    assert.deepEqual(row('worker-preflight-ok').expect, { arrived: 0, intercepted: 1, reported: [] });
    // the two measured limits: nothing arrives, and the run still says escaped (the preflight neither failed nor was answered outside 2xx)
    for (const [id, failure] of [['preflight-header-refused', 'net::ERR_FAILED (HeaderDisallowedByPreflightResponse)'], ['preflight-given-up', 'net::ERR_ABORTED']]) {
        const path = id === 'preflight-header-refused' ? 'nohdr/list' : 'list';
        const escaped = (over = {}) => ({ blockWrites: { escaped: [{ path: `/w/${id}/${path}`, failures: [failure], ...over }] }, notSent: [] });
        assert.deepEqual(row(id).expect, { arrived: 0, intercepted: 0, reported: ['escaped'] }, id);
        assert.equal(row(id).expectsWrite, false, `${id}: the trigger sends nothing, with or without capture`);
        assert.match(row(id).desc, /^MEASURED LIMIT of the four signals/, id);
        assert.deepEqual(row(id).check({ tag: id }, escaped()), [], id);
        assert.match(row(id).check({ tag: id }, escaped({ failures: [] }))[0], /not listed as escaped/, id);
        assert.match(row(id).check({ tag: id }, { ...escaped(), notSent: [{ path: `/w/${id}/${path}` }] })[0], /something was called notSent/, id);
    }
    // the --block rows: the text fails the preflight (an OPTIONS recorded as stopped by the text), the XHR behind it is notSent with the run's own doing as the reason, nothing arrives
    for (const id of ['block-preflight-failed', 'block-preflight-late']) assert.deepEqual(row(id).extraArgs, ['--block', '/block-me/'], id);
    const failed = row('block-preflight-failed');
    assert.deepEqual(failed.expect, { arrived: 0, intercepted: 1, reported: ['not-sent'] });
    const pre = (over = {}) => ({ method: 'OPTIONS', reason: 'pattern', answered: true, url: 'http://h/w/block-preflight-failed/block-me/list', ...over });
    const refusedByRun = (over = {}, more = {}) => ({ blockedRaw: [pre(over)], notSent: [{ method: 'POST', path: '/w/block-preflight-failed/block-me/list', why: ['its CORS preflight was failed by this run (net::ERR_BLOCKED_BY_CLIENT.Inspector)'], via: ['page'], ...more }] });
    const said = '[NOT_SENT] 1 non-GET request(s) were reported by the network layer but neither paused nor sent: ...';
    assert.deepEqual(failed.check({ tag: 'block-preflight-failed' }, refusedByRun(), {}, said), []);
    assert.match(failed.check({ tag: 'block-preflight-failed' }, refusedByRun({ method: 'POST' }), {}, said)[0], /only request the text stopped is not the failed preflight/);
    assert.match(failed.check({ tag: 'block-preflight-failed' }, refusedByRun({ answered: false }), {}, said)[0], /only request the text stopped is not the failed preflight/);
    assert.match(failed.check({ tag: 'block-preflight-failed' }, refusedByRun({}, { why: ['its CORS preflight failed (net::ERR_BLOCKED_BY_CLIENT)'] }), {}, said)[0], /not in notSent as failed by this run/);
    assert.match(failed.check({ tag: 'block-preflight-failed' }, { ...refusedByRun(), notSent: [] }, {}, said)[0], /not in notSent as failed by this run/);
    assert.deepEqual(failed.check({ tag: 'block-preflight-failed' }, refusedByRun(), {}, '[ESCAPED] 1 non-GET request(s)'), ['[NOT_SENT] is not said, or [ESCAPED] / [PREFLIGHT_PASSED] is']);
    assert.deepEqual(failed.check({ tag: 'block-preflight-failed' }, { ...refusedByRun(), preflightsLetThrough: 1 }, {}, said), ['the result still has a preflightsLetThrough']);
    // the end of the window: nothing arrives in it or after it
    const late = row('block-preflight-late');
    assert.deepEqual(late.expect, { arrived: 0, arrivedAfterEnd: 0, intercepted: 1, reported: ['not-sent'] });
    assert.equal(typeof late.afterEnd, 'function', 'it waits for what would arrive after the command ended');
    assert.deepEqual(late.check({ tag: 'block-preflight-late' }, { notSent: [{ path: '/w/block-preflight-late/block-me/late', why: ['its CORS preflight was failed by this run (net::ERR_BLOCKED_BY_CLIENT)'] }] }), []);
    assert.match(late.check({ tag: 'block-preflight-late' }, { notSent: [] })[0], /not in notSent as failed by this run/);
    // the same in a plain --block run (no --block-writes: no [ARMED] line, no blockWrites in the result)
    const plain = row('block-plain-preflight-late');
    assert.equal(plain.plain, true);
    assert.deepEqual(plain.extraArgs, ['--block', '/block-me/']);
    assert.deepEqual(plain.expect, { arrived: 0, arrivedAfterEnd: 0, intercepted: 1, reported: [] });
    assert.equal(typeof plain.afterEnd, 'function');
    const plainResult = (over = {}) => ({ notSent: [{ path: '/w/block-plain-preflight-late/block-me/plain-late', why: ['its CORS preflight was failed by this run (net::ERR_BLOCKED_BY_CLIENT)'] }], ...over });
    assert.deepEqual(plain.check({ tag: 'block-plain-preflight-late' }, plainResult(), {}, '[NOT_SENT] 1 non-GET request(s) were reported'), []);
    assert.match(plain.check({ tag: 'block-plain-preflight-late' }, plainResult({ notSent: [] }), {}, '[NOT_SENT] 1 non-GET request(s)')[0], /not in notSent as failed by this run/);
    assert.deepEqual(plain.check({ tag: 'block-plain-preflight-late' }, plainResult({ blockWrites: {} }), {}, '[NOT_SENT] 1 non-GET request(s)'), ['a plain --block run has a blockWrites']);
    assert.deepEqual(plain.check({ tag: 'block-plain-preflight-late' }, plainResult(), {}, '[ESCAPED] 1 non-GET request(s)'), ['[NOT_SENT] is not said, or [ESCAPED] / [PREFLIGHT_PASSED] is']);
    assert.equal(CASES.filter((c) => c.plain === true).length, 1, 'one plain row: the harness runs it without --block-writes');
    // F1: a dedicated worker's request that started before arming and was sent while armed is an escape via worker (the frame's row is its control)
    for (const [id, via] of [['worker-preflight-across-arming', 'worker'], ['iframe-preflight-across-arming', 'iframe']]) {
        assert.deepEqual(row(id).expect, { arrived: 1, intercepted: 0, reported: ['escaped'] }, id);
        const escaped = (over = {}) => ({ blockWrites: { escaped: [{ path: `/w/${id}/list`, via: [via], startedBeforeArming: 1, statuses: [200], ...over }], beforeArming: [] } });
        assert.deepEqual(row(id).check({ tag: id }, escaped()), [], id);
        assert.match(row(id).check({ tag: id }, escaped({ startedBeforeArming: 0 }))[0], /not listed as escaped/, id);
        assert.match(row(id).check({ tag: id }, escaped({ via: ['page'] }))[0], /not listed as escaped/, id);
        assert.match(row(id).check({ tag: id }, { blockWrites: { escaped: [], beforeArming: [{ path: `/w/${id}/list` }] } })[0], /not listed as escaped/, id);
    }
    // (what a limit row expects is reported, and an escape makes a window incomplete: the table agrees with itself)
    assert.deepEqual(differences(row('preflight-given-up'), { arrived: 0, arrivedAfterEnd: 0, exit: 1, result: { blockedRaw: [], blockWrites: { escaped: [{ path: '/w/preflight-given-up/list', failures: ['net::ERR_ABORTED'] }], complete: false, notCovered: ['1 request(s) that escaped'] }, notSent: [] }, problems: [] }), []);
});

test('the cases for a worker that lived only inside the window check what the result must say: named, origin only when it is gone, when it started (and ended), not complete, [NOT_COMPLETE] (F1 of the safety review)', () => {
    const c = { server: { origin: 'http://127.0.0.1:1', xsite: 'http://localhost:1' } };
    const item = (over = {}) => ({ kind: 'shared worker of the site (already gone)', url: 'http://127.0.0.1:1', createdAt: '2026-10-01T00:00:00.000Z', destroyedAt: '2026-10-01T00:00:01.000Z', ...over });
    const result = (over = {}, items = [item()]) => ({ blockWrites: { uncovered: items, complete: false, ...over } });
    const stderr = '[NOT_COMPLETE] the interception did NOT cover: x';
    const transient = CASES.find((x) => x.id === 'shared-worker-transient');
    assert.deepEqual(transient.check(c, result(), {}, stderr), []);
    assert.match(transient.check(c, result({}, []), {}, stderr)[0], /the worker was not named/);
    assert.match(transient.check(c, result({}, [item({ url: 'http://127.0.0.1:1/shared-worker.js' })]), {}, stderr)[0], /expected the origin only/);
    assert.match(transient.check(c, result({}, [item({ destroyedAt: null })]), {}, stderr)[0], /does not say when the worker started and ended/);
    assert.match(transient.check(c, result({}, [item({ createdAt: '2026-10-01T00:00:02.000Z' })]), {}, stderr)[0], /does not say when the worker started and ended/);
    assert.deepEqual(transient.check(c, result({ complete: true }), {}, stderr), ['the run says it is complete']);
    assert.deepEqual(transient.check(c, result(), {}, ''), ['no [NOT_COMPLETE] line']);
    // the navigation cases accept either name — Chrome may keep the worker until the end, and then the target list names it (with its address, as before)
    const navigate = CASES.find((x) => x.id === 'shared-worker-navigate');
    assert.deepEqual(navigate.check(c, result({}, [item({ kind: 'shared worker of the site', url: 'http://127.0.0.1:1/shared-worker.js', destroyedAt: null })]), {}, stderr), []);
    assert.deepEqual(navigate.check(c, result(), {}, stderr), []);
    assert.match(navigate.check(c, result({}, [item({ kind: 'service worker of the site' })]), {}, stderr)[0], /the worker was not named/);
    assert.match(navigate.check(c, result({}, [item({ kind: 'shared worker of the site', createdAt: undefined })]), {}, stderr)[0], /does not say when the worker started/);
    // the cross-site holder: the worker is named through the frame's origin (localhost is accepted for it), and the removal of the frame is named too
    const xsite = CASES.find((x) => x.id === 'shared-worker-xsite-transient');
    assert.deepEqual(xsite.check(c, result({}, [item({ kind: 'shared worker of a frame of this tab (already gone)', url: 'http://localhost:1' })]), {}, stderr), []);
    assert.deepEqual(xsite.expect.reported, ['uncovered:frame closed while armed', 'uncovered:shared worker of a frame of this tab (already gone)']);
    // the control: another site's worker is not named as a worker (its window is)
    assert.deepEqual(CASES.find((x) => x.id === 'shared-worker-other-site').expect.reported, ['uncovered:new window while armed (opener not known, already closed)']);
});

test('R1 of the second review: the rows for a worker of the same site or of a page the tab went to check what the result must say — named with the origin only (origin2 included), when it started, not complete, [NOT_COMPLETE]', () => {
    const c = { server: { origin: 'http://127.0.0.1:1', xsite: 'http://localhost:1', origin2: 'http://127.0.0.1:2' } };
    const item = (over = {}) => ({ kind: 'shared worker of a related origin (already gone)', url: 'http://127.0.0.1:2', createdAt: '2026-10-01T00:00:00.000Z', destroyedAt: '2026-10-01T00:00:01.000Z', ...over });
    const result = (over = {}, items = [item()]) => ({ blockWrites: { uncovered: items, complete: false, ...over } });
    const stderr = '[NOT_COMPLETE] the interception did NOT cover: x';
    const transient = CASES.find((x) => x.id === 'shared-worker-same-site-transient');
    assert.deepEqual(transient.expect.reported, ['uncovered:shared worker of a related origin (already gone)']);
    assert.deepEqual(transient.check(c, result(), {}, stderr), []);
    assert.match(transient.check(c, result({}, [item({ url: 'http://127.0.0.1:2/shared-worker.js' })]), {}, stderr)[0], /expected the origin only/);
    assert.match(transient.check(c, result({}, []), {}, stderr)[0], /the worker was not named/);
    assert.deepEqual(transient.check(c, result({ complete: true }), {}, stderr), ['the run says it is complete']);
    for (const id of ['shared-worker-after-navigation-xsite', 'shared-worker-after-navigation-same-site']) {
        const row = CASES.find((x) => x.id === id);
        assert.deepEqual(row.check(c, result({}, [item({ kind: 'shared worker of a related origin', url: 'http://localhost:1/shared-worker.js', destroyedAt: null })]), {}, stderr), [], id);
        assert.deepEqual(row.check(c, result(), {}, stderr), [], `${id}: either name`);
    }
    // the row that names the same-site worker at arming has no check but says it must be named before [ARMED]
    assert.equal(CASES.find((x) => x.id === 'shared-worker-same-site-at-arming').uncoveredAtArming, true);
    // the control for another site opens a tab of a host that really is another site — not origin2, which is the same site as origin
    const src = fs.readFileSync(TOOL, 'utf8');
    assert.match(src, /const otherSiteWorker = async \(c\) => \{\s+const \{ targetId \} = await browserCall\(c\.chrome, 'Target\.createTarget', \{ url: `\$\{c\.server\.origin3\}\/page\.html` \}\);/);
});

test('R2 of the second review: the rows for the tab a --url run opened check what the result must say — the handlers\' requests are in the recording, nothing escaped, the page was left (frozen, with its frames), the run is complete', () => {
    const result = (over = {}, names = ['pagehide-beacon', 'pagehide-fetch', 'unload-beacon']) => ({ blockedRaw: names.map((n) => ({ url: `http://h/w/x/${n}` })), blockWrites: { armed: true, complete: true, leftPage: { navigated: true, scriptsOff: { in: 1, of: 1 }, frames: { navigated: 0, of: 0 } }, ...over } });
    const close = CASES.find((x) => x.id === 'url-mode-close-unload');
    assert.deepEqual(close.check({}, result(), {}, ''), []);
    assert.deepEqual(close.check({}, result({}, ['pagehide-beacon', 'pagehide-fetch']), {}, ''), ['unload-beacon is not in the recording']);
    assert.deepEqual(close.check({}, result(), {}, '[ESCAPED] 1 non-GET'), ['something escaped']);
    assert.deepEqual(close.check({}, result({ armed: false }), {}, ''), ['the window was not armed']);
    const interrupt = CASES.find((x) => x.id === 'url-mode-interrupt-unload');
    assert.deepEqual(interrupt.check({}, {}, {}, '[INTERRUPTED] the tab this run opened (target ABCD1234) was closed'), []);
    assert.deepEqual(interrupt.check({}, {}, {}, ''), ['the interrupt did not say that the tab was closed']);
    const before = CASES.find((x) => x.id === 'url-mode-leave-beforeunload');
    assert.deepEqual(before.check({}, result()), []);
    assert.match(before.check({}, result({ leftPage: { navigated: false, scriptsOff: { in: 1, of: 1 } } }))[0], /the page was not left cleanly/);
    assert.match(before.check({}, result({ leftPage: { navigated: true, scriptsOff: { in: 0, of: 1 } } }))[0], /the page was not left cleanly/);
    assert.match(before.check({}, result({ complete: false }))[0], /the page was not left cleanly/);
    const retry = CASES.find((x) => x.id === 'url-mode-end-retry');
    assert.deepEqual(retry.check({}, result(), {}, ''), []);
    assert.deepEqual(retry.check({}, result(), {}, '[RELEASED] 1 intercepted request(s)'), ['a request that never left was called released or escaped']);
    assert.deepEqual(retry.check({}, result({ leftPage: { navigated: false } }), {}, ''), ['the page was not left under the interception']);
    const frame = CASES.find((x) => x.id === 'url-mode-leave-xsite-frame');
    assert.deepEqual(frame.check({}, result({ leftPage: { navigated: true, scriptsOff: { in: 2, of: 2 }, frames: { navigated: 1, of: 1 } } })), []);
    assert.match(frame.check({}, result({ leftPage: { navigated: true, scriptsOff: { in: 2, of: 2 }, frames: { navigated: 0, of: 1 } } }))[0], /the frame was not navigated away by itself/);
    // what the browser sends as a page goes (fetchLater) is not paused: the rows pin that it arrives and is listed as escaped
    for (const id of ['fetch-later', 'url-mode-leave-fetch-later']) assert.deepEqual(CASES.find((x) => x.id === id).expect, id === 'fetch-later' ? { arrived: 1, intercepted: 0, reported: ['escaped'] } : { arrived: 1, arrivedAfterEnd: 0, intercepted: 0, reported: ['escaped'] }, id);
});

test('a row whose page leaves for a non-http address closes its tab itself: the clean-up between rows closes only the tabs on http (it keeps the browser\'s own blank tab), and a tab left on about:blank keeps the page it left — and its SharedWorker — in the back/forward cache, for every row after it', () => {
    const leaving = CASES.filter((c) => /about:blank/.test(String(c.fire)));
    assert.ok(leaving.length >= 1, 'there is such a row');
    for (const c of leaving) assert.equal(typeof c.teardown, 'function', `${c.id} closes its own tab`);
});

test('--list prints every case with what it expects and starts nothing (no browser, no server)', async () => {
    let text = '';
    const code = await main(['--list'], { out: (s) => { text += s; }, launch: never('launch'), startServer: never('startServer'), dy: never('capture') });
    assert.equal(code, 0);
    for (const c of CASES) assert.ok(text.includes(c.id) && text.includes(c.desc), c.id);
    assert.equal((text.match(/expect: arrived/g) ?? []).length, CASES.length);
});

test('--list as a real process: exits 0 at once, even with no Chrome anywhere', () => {
    const started = Date.now();
    const r = spawnSync(process.execPath, [TOOL, '--list'], { encoding: 'utf8', env: { ...process.env, CHROME_BIN: '/nonexistent/chrome', DY_CDP_ENDPOINT: 'http://127.0.0.1:9' }, timeout: 20000 });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(Date.now() - started < 8000, 'nothing was started');
    for (const c of CASES) assert.ok(r.stdout.includes(c.id), c.id);
    assert.equal(r.stderr, '');
});

test('bad arguments are refused before anything starts; the operator\'s debugging port is refused, in the environment and for whatever port Chrome picked', async () => {
    const deps = (extra = {}) => ({ out() {}, err() {}, launch: never('launch'), startServer: never('startServer'), ...extra });
    assert.equal(await main(['--nope'], deps()), 2);
    assert.equal(await main(['--case', 'no-such-case'], deps()), 2);
    assert.equal(await main(['--seconds', '3', '--arm-after', '5'], deps()), 2);
    assert.equal(await main(['--arm-after', '0'], deps()), 2);
    assert.equal(await main(['--slow', '0.5'], deps()), 2);
    assert.equal(await main(['--slow', 'abc'], deps()), 2);
    assert.equal(await main(['--help'], deps()), 0);
    const saved = process.env.DY_CDP_ENDPOINT;
    process.env.DY_CDP_ENDPOINT = 'http://127.0.0.1:9222';
    try {
        let said = '';
        assert.equal(await main([], deps({ err: (s) => { said += s; } })), 2);
        assert.match(said, /refusing to run with DY_CDP_ENDPOINT pointing at 9222/);
    } finally { if (saved === undefined) delete process.env.DY_CDP_ENDPOINT; else process.env.DY_CDP_ENDPOINT = saved; }
    assert.throws(() => assertNotDebugPort(9222), /refusing port 9222.*Chrome-Debug/);
    assert.throws(() => assertNotDebugPort('9222'), /9222/);
    assert.doesNotThrow(() => assertNotDebugPort(9223));
    assert.doesNotThrow(() => assertNotDebugPort(54321));
    // a launcher that reports 9222 is refused, the browser it started is killed and the server is closed
    let killed = 0; let closed = 0;
    await assert.rejects(main(['--case', 'fetch-post'], {
        out() {}, err() {}, launch: async () => ({ port: 9222, version: 'x', profile: '/nonexistent', kill: async () => { killed += 1; return true; } }),
        startServer: async () => ({ origin: 'http://127.0.0.1:1', xsite: 'http://localhost:1', close() { closed += 1; } }), dy: never('capture'),
    }), /refusing port 9222/);
    assert.deepEqual([killed, closed], [1, 1]);
});

test('launchChrome: no Chrome is an error; a Chrome that picked 9222 is refused and cleaned up; the profile is removed even if that is slow', async () => {
    await assert.rejects(launchChrome({ chrome: null }), /no Chrome found/);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-e2e-test-'));
    const seen = [];
    try {
        const spawn = (bin, args, opt) => {
            seen.push({ bin, args, opt });
            const profile = args.find((a) => a.startsWith('--user-data-dir=')).slice('--user-data-dir='.length);
            fs.writeFileSync(path.join(profile, 'DevToolsActivePort'), '9222\n/devtools/browser/x\n');
            return { pid: 2 ** 22, kill(signal) { childKills.push(signal); } };
        };
        const removed = [];
        const killedGroups = [];
        const childKills = [];
        await assert.rejects(launchChrome({ chrome: '/fake/chrome', spawn, profileRoot: root, killGroup: (pid) => { killedGroups.push(pid); }, removeProfile: async (dir) => { removed.push(dir); return true; } }), /refusing port 9222/);
        assert.deepEqual(killedGroups, [2 ** 22], 'the whole process group of the browser it started is killed (Chrome\'s helpers too)');
        assert.deepEqual(childKills, ['SIGKILL'], 'and the browser process itself');
        assert.equal(seen.length, 1);
        const args = seen[0].args;
        assert.ok(args.includes('--headless=new') && args.includes('--remote-debugging-port=0'), 'headless, and a port Chrome picks itself');
        assert.ok(args.some((a) => /^--user-data-dir=.*dy-capture-e2e-/.test(a)), 'a fresh temporary profile');
        assert.equal(args.some((a) => /9222/.test(a)), false);
        // (safety F7, records F8) every page it loads is on this machine: the system's proxy must not be asked — on a machine that has one, navigations to the test server stalled for
        // 8 to 30 s and the tool read that as ERROR / DEAD
        assert.ok(args.includes('--no-proxy-server'), 'no proxy: the pages are on loopback');
        // (and no keychain: on macOS a fresh headless profile asked it for its cookie key, and every navigation of the tool's pages hung — the tool timed out on its first case)
        assert.ok(args.includes('--use-mock-keychain'), 'a mock keychain');
        assert.deepEqual(removed.length, 1);
        assert.ok(removed[0].startsWith(root), 'the profile it removes is the one it made');
        assert.equal(seen[0].opt.detached, true, 'its own process group, so the helpers die with it');
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('removeDir retries while Chrome\'s helpers still hold files, and gives up quietly', async () => {
    let calls = 0; const waits = [];
    const flaky = () => { calls += 1; if (calls < 3) throw Object.assign(new Error('ENOTEMPTY'), { code: 'ENOTEMPTY' }); };
    assert.equal(await removeDir('/x', { rm: flaky, wait: async (ms) => { waits.push(ms); }, attempts: 5, waitMs: 500 }), true);
    assert.deepEqual([calls, waits], [3, [500, 500]]);
    calls = 0;
    assert.equal(await removeDir('/x', { rm: () => { calls += 1; throw new Error('busy'); }, wait: async () => {}, attempts: 4 }), false);
    assert.equal(calls, 4);
});

test('captureIo: what the tool hands to capture — nothing printed, no environment, and the per-tab locks in a directory of the tool\'s own, never the operator\'s ~/.douyin-engineering/locks (safety F7, records F8)', () => {
    const work = path.join(os.tmpdir(), 'dy-e2e-work-x');
    const seen = [];
    const io = captureIo(work, { makeTransport: () => 'T', stderr: { write: (s) => seen.push(s) } });
    assert.equal(io.lockDir, path.join(work, 'locks'), 'inside the output directory the tool removes at its end');
    assert.ok(!io.lockDir.startsWith(os.homedir()) || work.startsWith(os.homedir()), 'not under the home directory (unless the work directory is)');
    assert.deepEqual(io.env, {}, 'no environment: nothing of the operator\'s is read');
    assert.equal(io.makeTransport(), 'T');
    io.stdout.write('x');
    io.stderr.write('y');
    assert.deepEqual(seen, ['y'], 'stdout goes nowhere, stderr goes to the function it was given');
    // both places that start a capture use it (the run on a tab that exists and the run with --url): a scan of the source, as no browser is started here
    const src = fs.readFileSync(TOOL, 'utf8');
    const starts = src.match(/\bdy\(\['capture'/g) ?? [];
    assert.equal(starts.length, 2, 'two places start capture');
    assert.equal((src.match(/\bcaptureIo\(/g) ?? []).length, 3, 'the definition and both calls');
});

test('findChrome: CHROME_BIN first, then the usual places, else nothing', () => {
    const only = (...paths) => (p) => paths.includes(p);
    assert.equal(findChrome({ CHROME_BIN: '/mine/chrome' }, only('/mine/chrome', '/usr/bin/chromium')), '/mine/chrome');
    assert.equal(findChrome({ CHROME_BIN: '/mine/chrome' }, only('/usr/bin/chromium')), '/usr/bin/chromium');
    assert.equal(findChrome({}, () => false), null);
});

test('reportedOf and differences: what the result names for a case, compared with what the case expects', () => {
    const result = { blockWrites: {
        escaped: [{ path: '/w/a/x' }, { path: '/w/other/y' }], beforeArming: [{ path: '/w/b/z' }], servedByServiceWorker: [{ path: '/w/a/x' }], websocketFrames: [{ url: '/w/a/ws', frames: 1 }],
        uncovered: [{ kind: 'shared worker of the site' }, { kind: 'open WebSocket' }],
    } };
    assert.deepEqual(reportedOf(result, 'a'), ['escaped', 'served-by-service-worker', 'uncovered:open WebSocket', 'uncovered:shared worker of the site', 'websocket']);
    assert.deepEqual(reportedOf(result, 'b'), ['beforeArming', 'uncovered:open WebSocket', 'uncovered:shared worker of the site', 'websocket']);
    assert.deepEqual(reportedOf({}, 'a'), []);
    // (QP-E01: what the browser refused before it left is named — notSent is a list of the result's top level — and does not make a whole window incomplete)
    assert.deepEqual(reportedOf({ notSent: [{ path: '/w/a/x' }], blockWrites: {} }, 'a'), ['not-sent']);
    assert.deepEqual(reportedOf({ notSent: [{ path: '/w/b/x' }], blockWrites: {} }, 'a'), []);
    const refused = { id: 'a', expect: { arrived: 0, intercepted: 0, reported: ['not-sent'] } };
    assert.deepEqual(differences(refused, { arrived: 0, arrivedAfterEnd: 0, result: { blockedRaw: [], notSent: [{ path: '/w/a/x' }], blockWrites: { complete: true, notCovered: [] } }, problems: [] }), []);
    const def = { id: 'a', expect: { arrived: 0, intercepted: 1, reported: [] } };
    const whole = { complete: true, notCovered: [] };
    const ok = { arrived: 0, arrivedAfterEnd: 0, result: { blockedRaw: [{ url: 'http://h/w/a/x' }], blockWrites: whole }, problems: [] };
    assert.deepEqual(differences(def, ok), []);
    assert.deepEqual(differences(def, { ...ok, arrived: 1 }), ['arrived 1, expected 0']);
    assert.deepEqual(differences(def, { ...ok, result: { blockedRaw: [], blockWrites: whole } }), ['intercepted 0, expected 1']);
    assert.match(differences(def, { ...ok, result: { blockedRaw: [{ url: 'http://h/w/a/x' }], blockWrites: { escaped: [{ path: '/w/a/y' }], complete: false, notCovered: ['1 request(s) that escaped'] } } })[0], /reported \[escaped\], expected \[\]/);
    assert.deepEqual(differences(def, { ...ok, problems: ['the page did not stay'] }), ['the page did not stay']);
    assert.deepEqual(differences(def, { error: 'boom' }), ['error: boom']);
    const storm = { id: 'a', expect: { arrived: '*', intercepted: '>0', reported: '*' } };
    assert.deepEqual(differences(storm, { ...ok, arrived: 40 }), []);
    assert.deepEqual(differences({ id: 'a', expect: { arrived: 0, arrivedAfterEnd: 1, intercepted: 0, reported: [] } }, { arrived: 0, arrivedAfterEnd: 1, result: { blockedRaw: [], blockWrites: whole }, problems: [] }), []);
    assert.deepEqual(differences(def, { ...ok, result: { blockedRaw: [{ url: 'http://h/w/a/x' }], blockWrites: {} } }), ['blockWrites.complete does not follow from blockWrites.notCovered'], 'a result without complete / notCovered is a difference: the real tool always writes them');
});

test('differences for a run that must be refused (F3 of the safety review): exit 2 before the browser is touched, the refusal said, no result, nothing at the server', () => {
    const def = CASES.find((c) => c.id === 'reload-post-result');
    assert.equal(def.refuses, true);
    assert.deepEqual(def.extraArgs, ['--reload']);
    const ok = { exit: 2, stderr: '[USAGE] --reload cannot go with --block-writes: x\n', result: null, arrived: 0, arrivedAfterEnd: 0, problems: [] };
    assert.deepEqual(differences(def, ok), []);
    assert.deepEqual(differences(def, { ...ok, exit: 0 }), ['capture exited 0, expected 2 (refused before it touched the browser)']);
    assert.deepEqual(differences(def, { ...ok, stderr: 'something else\n' }), ['the refusal is not said ([USAGE])']);
    assert.deepEqual(differences(def, { ...ok, result: { blockWrites: {} } }), ['a refused run wrote a result']);
    assert.deepEqual(differences(def, { ...ok, arrived: 1 }), ['1 write(s) arrived at the server although the run was refused']);
    assert.deepEqual(differences(def, { ...ok, arrivedAfterEnd: 2 }), ['2 write(s) arrived at the server although the run was refused']);
    assert.deepEqual(differences(def, { ...ok, problems: ['the page was reloaded'] }), ['the page was reloaded']);
    assert.deepEqual(differences(def, { error: 'boom' }), ['error: boom']);
});

test('expectedExit and differences: the exit code of capture must follow from its result — 1 for an escape, an unanswered write or a lost connection; 0 otherwise (uncovered targets and WebSocket messages are reported, they do not change it)', () => {
    assert.equal(expectedExit({ blockWrites: {} }), 0);
    assert.equal(expectedExit({ blockWrites: { uncovered: [{ kind: 'shared worker of the site' }], beforeArming: [{ path: '/w/a/x' }] } }), 0, 'named but unseen, or before arming: not an escape');
    assert.equal(expectedExit({ blockWrites: { escaped: [{ path: '/w/a/x' }] } }), 1);
    assert.equal(expectedExit({ blockWrites: { notFailed: [{ path: '/w/a/x' }] } }), 1);
    assert.equal(expectedExit({ blockWrites: { websocketFrames: [{ frames: 1 }] } }), 0, 'a heartbeat must not make 1 the normal result');
    assert.equal(expectedExit({ blockWrites: { connectionLost: true } }), 1);
    assert.equal(expectedExit(null), 0);
    const def = { id: 'a', expect: { arrived: 0, intercepted: 1, reported: [] } };
    const rec = (exit, blockWrites = { complete: true, notCovered: [] }) => ({ arrived: 0, arrivedAfterEnd: 0, exit, result: { blockedRaw: [{ url: 'http://h/w/a/x' }], blockWrites }, problems: [] });
    const escaped = { escaped: [{ path: '/w/a/y' }], complete: false, notCovered: ['1 request(s) that escaped'] };
    assert.deepEqual(differences(def, rec(0)), []);
    assert.deepEqual(differences(def, rec(1)), ['capture exited 1, expected 0 for what the result says']);
    const leak = { id: 'a', expect: { arrived: 0, intercepted: 1, reported: ['escaped'] } };
    assert.deepEqual(differences(leak, rec(1, escaped)), []);
    assert.deepEqual(differences(leak, rec(0, escaped)), ['capture exited 0, expected 1 for what the result says']);
});

test('the local server: pages on 127.0.0.1 and on localhost (another site), only /w/ requests are logged as arrivals, and everything stays on loopback', async () => {
    const s = await startServer();
    try {
        assert.match(s.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
        assert.match(s.xsite, /^http:\/\/localhost:\d+$/);
        assert.equal(new URL(s.xsite).port, new URL(s.origin).port, 'localhost is the same server on another host name');
        assert.notEqual(new URL(s.origin2).port, new URL(s.origin).port);
        // origin2 is another ORIGIN of the same SITE (the same host), origin3 another SITE than both (the IPv6 loopback address is a host of its own)
        assert.equal(new URL(s.origin2).hostname, new URL(s.origin).hostname);
        assert.match(s.origin3, /^http:\/\/\[::1\]:\d+$/);
        assert.equal(new URL(s.origin3).port, new URL(s.origin).port);
        assert.equal((await fetch(`${s.origin3}/page.html`)).status, 200, 'and it is served');
        const page = await fetch(`${s.origin}/page.html`);
        assert.equal(page.status, 200);
        assert.match(await page.text(), /cases\.js/);
        assert.equal(s.arrivals.length, 0, 'a page is not an arrival');
        await fetch(`${s.origin}/w/t1/save`, { method: 'POST', body: '{"a":1}' });
        await fetch(`${s.xsite}/w/t1/other`, { method: 'PUT', body: 'x' });
        await fetch(`${s.origin}/w/t2/read`);
        assert.deepEqual(s.forTag('t1').map((a) => [a.method, a.path, a.bodyLen]), [['POST', '/w/t1/save', 7], ['PUT', '/w/t1/other', 1]]);
        assert.deepEqual(s.forTag('t2').map((a) => a.method), ['GET']);
        const redirect = await fetch(`${s.origin}/w/t3/r307`, { method: 'POST', body: 'k=v', redirect: 'manual' });
        assert.deepEqual([redirect.status, redirect.headers.get('location')], [307, '/w/t3/r307-final']);
        s.reset();
        assert.equal(s.arrivals.length, 0);
    } finally { s.close(); }
});

test('summarize: the closing line and the exit code — 0 only when every case was as expected', () => {
    assert.deepEqual(summarize([{ id: 'a', diff: [] }, { id: 'b', diff: [] }]), { text: '\n2/2 cases as expected\n', code: 0 });
    assert.deepEqual(summarize([{ id: 'a', diff: [] }, { id: 'b', diff: ['arrived 1, expected 0'] }, { id: 'c', diff: ['x'] }]), { text: '\n1/3 cases as expected; UNEXPECTED: b, c\n', code: 1 });
});

test('captureWindow: --slow stretches the window handed to capture as well, in whole seconds, and it stays longer than the arming delay', () => {
    assert.deepEqual(captureWindow(8, 3, 1), { seconds: 8, armAfter: 3 });
    assert.deepEqual(captureWindow(8, 3, 2), { seconds: 16, armAfter: 6 });
    assert.deepEqual(captureWindow(8, 3, 1.5), { seconds: 12, armAfter: 5 });
    assert.deepEqual(captureWindow(4, 3, 1), { seconds: 4, armAfter: 3 });
    assert.deepEqual(captureWindow(3, 3, 1), { seconds: 4, armAfter: 3 }, 'never as long as the arming delay');
});

test('--slow multiplies every pause of the tool (a lower bound, so a loaded machine cannot fail it)', async () => {
    setSlow(4);
    try {
        const t0 = Date.now();
        await pause(25);
        assert.ok(Date.now() - t0 >= 90, `a 25 ms pause took ${Date.now() - t0} ms with a factor of 4`);
    } finally { setSlow(1); }
});

test('signalCleanup: a signal kills the browsers it started and removes their profiles, removes the output directory, closes the server and exits 130', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-e2e-signal-'));
    try {
        const profile = path.join(base, 'profile'); const workDir = path.join(base, 'out');
        fs.mkdirSync(profile); fs.mkdirSync(workDir); fs.writeFileSync(path.join(profile, 'x'), '1');
        const calls = [];
        const handler = signalCleanup({ chromes: () => [{ killNow: () => calls.push('kill'), profile }], workDirs: [workDir], servers: [{ close: () => calls.push('close') }], exit: (c) => calls.push(`exit ${c}`) });
        assert.deepEqual(calls, [], 'nothing happens until the signal');
        handler();
        assert.deepEqual(calls, ['kill', 'close', 'exit 130']);
        assert.equal(fs.existsSync(profile), false, 'the profile is gone');
        assert.equal(fs.existsSync(workDir), false, 'the output directory is gone');
        // a browser that cannot be killed or a directory that cannot be removed does not stop the rest
        const calls2 = [];
        signalCleanup({ chromes: () => [{ killNow: () => { throw new Error('gone'); }, profile: '/nonexistent/p' }], workDirs: ['/nonexistent/o'], servers: [{ close: () => { throw new Error('closed'); } }], exit: (c) => calls2.push(c) })();
        assert.deepEqual(calls2, [130]);
    } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('main registers the signal cleanup before it starts anything and unregisters it when it ends, however it ends', async () => {
    let handler = null; let unregistered = 0; let launched = 0;
    const deps = { out() {}, err() {}, onSignal: (fn) => { handler = fn; return () => { unregistered += 1; }; }, startServer: async () => ({ origin: 'http://127.0.0.1:1', xsite: 'http://localhost:1', close() {} }), launch: async () => { launched += 1; assert.equal(typeof handler, 'function', 'registered before the browser was started'); throw new Error('no browser here'); } };
    await assert.rejects(main(['--case', 'fetch-post'], deps), /no browser here/);
    assert.equal(launched, 1);
    assert.equal(unregistered, 1, 'unregistered after a failure too');
});

test('a browser started by launchChrome is known to the signal cleanup until it is killed (a fake DevTools endpoint on loopback, no browser)', async () => {
    const http = await import('node:http');
    const srv = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ Browser: 'Fake/1', webSocketDebuggerUrl: 'ws://127.0.0.1:1/x' })); });
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-e2e-launched-'));
    const killed = [];
    const PID = (2 ** 22) + 1;
    try {
        const spawn = (bin, args) => {
            const profile = args.find((a) => a.startsWith('--user-data-dir=')).slice('--user-data-dir='.length);
            fs.writeFileSync(path.join(profile, 'DevToolsActivePort'), `${srv.address().port}\n/devtools/browser/x\n`);
            return { pid: PID, kill() {} };
        };
        const chrome = await launchChrome({ chrome: '/fake/chrome', spawn, profileRoot: root, killGroup: (pid) => { killed.push(pid); }, removeProfile: async (dir) => { fs.rmSync(dir, { recursive: true, force: true }); return true; } });
        assert.equal(chrome.pid, PID);
        assert.match(chrome.profile, /dy-capture-e2e-/);
        let exitCode = null;
        signalCleanup({ exit: (code) => { exitCode = code; } })(); // the default list: everything launched and not yet killed
        assert.ok(killed.includes(PID), 'the signal cleanup killed the browser that was launched');
        assert.equal(fs.existsSync(chrome.profile), false, 'and removed its profile');
        assert.equal(exitCode, 130);
        killed.length = 0;
        await chrome.kill(); // its own kill: from now on the cleanup does not know it
        assert.deepEqual(killed, [], 'already killed by the cleanup: not a second time (its process group id may be somebody else\'s by now)');
        killed.length = 0;
        signalCleanup({ exit() {} })();
        assert.deepEqual(killed, [], 'a browser that was killed is no longer on the list');
        // the other order: kill() first, then a signal — the browser is killed once
        const second = await launchChrome({ chrome: '/fake/chrome', spawn: (bin, args) => spawn(bin, args), profileRoot: root, killGroup: (pid) => { killed.push(pid); }, removeProfile: async (dir) => { fs.rmSync(dir, { recursive: true, force: true }); return true; } });
        await second.kill();
        assert.deepEqual(killed, [PID], 'kill() killed it');
        signalCleanup({ exit() {} })();
        assert.deepEqual(killed, [PID], 'and it is not on the list any more');
    } finally { srv.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('differences: blockWrites.complete must follow from notCovered and can never be true while the result reports something; what exists at arming must be named before [ARMED]', () => {
    const def = { id: 'a', expect: { arrived: 0, intercepted: 1, reported: [] } };
    const rec = (blockWrites, extra = {}) => ({ arrived: 0, arrivedAfterEnd: 0, exit: 0, result: { blockedRaw: [{ url: 'http://h/w/a/x' }], blockWrites }, problems: [], ...extra });
    assert.deepEqual(differences(def, rec({ complete: true, notCovered: [] })), []);
    assert.deepEqual(differences(def, rec({ complete: false, notCovered: ['x'] })).filter((d) => /complete/.test(d)), []);
    assert.deepEqual(differences(def, rec({ complete: true, notCovered: ['x'] })), ['blockWrites.complete does not follow from blockWrites.notCovered']);
    assert.deepEqual(differences(def, rec({ complete: false, notCovered: [] })), ['blockWrites.complete does not follow from blockWrites.notCovered']);
    // what went out before arming is listed apart: it does not make the window incomplete
    const tracking = { id: 'a', expect: { arrived: 0, intercepted: 1, reported: ['beforeArming'] } };
    assert.deepEqual(differences(tracking, rec({ complete: true, notCovered: [], beforeArming: [{ path: '/w/a/z' }] })), []);
    const worker = { id: 'a', expect: { arrived: 0, intercepted: 1, reported: ['uncovered:shared worker of the site'] } };
    assert.match(differences(worker, rec({ complete: true, notCovered: [], uncovered: [{ kind: 'shared worker of the site' }] }))[0], /complete is true although the result reports \[uncovered:shared worker of the site\]/);
    const atArming = { ...def, uncoveredAtArming: true };
    assert.deepEqual(differences(atArming, rec({ complete: true, notCovered: [] }, { uncoveredBeforeArmed: true })), []);
    assert.deepEqual(differences(atArming, rec({ complete: true, notCovered: [] }, { uncoveredBeforeArmed: false })), ['what exists at arming was not named before [ARMED]']);
    assert.deepEqual(differences({ ...def, uncoveredAtArming: false }, rec({ complete: true, notCovered: [] }, { uncoveredBeforeArmed: true })), ['an [UNCOVERED] line came before [ARMED] although nothing existed then']);
});

test('main: a case whose trigger sent nothing without capture is DEAD and makes the run exit 1; a case that is not as expected is UNEXPECTED; a race case is run several times and every run counts (a fake browser, no Chrome)', async () => {
    let text = '';
    const calls = [];
    const server = { origin: 'http://127.0.0.1:1', xsite: 'http://localhost:1', origin2: 'http://127.0.0.1:2', arrivals: [], close() {} };
    const chrome = { port: 55555, version: 'Fake/1', pid: 1, profile: '/nonexistent/profile', async kill() { return true; }, killNow() {} };
    const okRec = { arrived: 0, arrivedAfterEnd: 0, arrivedTotal: 0, result: { blockedRaw: [{ url: 'http://h/w/fetch-post/x' }], blockWrites: { complete: true, notCovered: [] } }, problems: [], exit: 0 };
    const runOne = async (def, { armed }) => {
        calls.push(`${def.id}:${armed ? 'armed' : 'baseline'}`);
        if (!armed) return { arrivedTotal: def.id === 'fetch-post' ? 0 : 1 }; // fetch-post's trigger is dead
        if (def.id === 'xhr-put') return { ...okRec, arrived: 1 }; // arrived 1, expected 0
        return { ...okRec, result: { blockedRaw: [{ url: `http://h/w/${def.id}/x` }], blockWrites: { complete: true, notCovered: [] } } };
    };
    const code = await main(['--case', 'fetch-post,xhr-put,beacon'], { out: (s) => { text += s; }, err() {}, launch: async () => chrome, startServer: async () => server, dy: never('capture'), runOne, onSignal: () => () => {}, exit() {} });
    assert.equal(code, 1);
    assert.match(text, /fetch-post +DEAD .*UNEXPECTED: the trigger did not send anything without capture \(DEAD\)/);
    assert.match(text, /xhr-put +yes .*UNEXPECTED: arrived 1, expected 0/);
    assert.match(text, /beacon +yes .*as expected/);
    assert.match(text, /1\/3 cases as expected; UNEXPECTED: fetch-post, xhr-put/);
    assert.deepEqual(calls, ['fetch-post:baseline', 'fetch-post:armed', 'xhr-put:baseline', 'xhr-put:armed', 'beacon:baseline', 'beacon:armed']);
    // a race case runs its armed part again, and a difference in any run is reported with its number
    calls.length = 0;
    text = '';
    let storms = 0;
    const stormRun = async (def, { armed }) => {
        calls.push(`${def.id}:${armed ? 'armed' : 'baseline'}`);
        if (!armed) return { arrivedTotal: 5 };
        storms += 1;
        return { ...okRec, arrived: 3, result: { blockedRaw: [{ url: 'http://h/w/storm-window-end/s1', answered: true }], blockWrites: { complete: true, notCovered: [], notFailed: storms === 2 ? [{ path: '/x' }] : [], escaped: [] } }, problems: storms === 2 ? ['1 write(s) the result calls intercepted reached the server'] : [] };
    };
    const stormCode = await main(['--case', 'storm-window-end'], { out: (s) => { text += s; }, err() {}, launch: async () => chrome, startServer: async () => server, dy: never('capture'), runOne: stormRun, onSignal: () => () => {}, exit() {} });
    assert.equal(storms, 3, 'three armed runs');
    assert.deepEqual(calls, ['storm-window-end:baseline', 'storm-window-end:armed', 'storm-window-end:armed', 'storm-window-end:armed']);
    assert.match(text, /run 2: 1 write\(s\) the result calls intercepted reached the server/);
    assert.doesNotMatch(text, /run 1:|run 3:/);
    assert.equal(stormCode, 1);
});
