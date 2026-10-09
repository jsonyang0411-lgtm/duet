import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CASES, captureWindow, differences, expectedExit, scriptWindow, startServer } from '../tools/capture-e2e.mjs';
import { actsOnPage, parseSteps } from '../src/page-driver.mjs';
import { scriptFits } from '../src/capture-script.mjs';

// The real-browser rows of `capture --script` (tools/capture-e2e.mjs). The browser is not started here: what is checked is the shape of the rows, that every script is one the run
// would accept for the windows the table uses, and the local pages and server they depend on.
const SCRIPT_ROWS = ['script-click-delete', 'script-uncovered-not-run', 'script-despite-uncovered', 'script-logout-xhr', 'script-logout-nav', 'script-logout-page', 'script-logout-image', 'script-survey-only', 'script-window-open', 'script-dialog', 'script-interrupt'];
// S2-01: the rows whose STEPS only look, run bare (no --block-writes, no --out) and must be refused: a page that asks by itself and writes on its No branch (or after an alert)
const LOOK_ROWS = { 'script-dialog-accept-look': { ask: 'autoconfirm', policy: 'accept' }, 'script-dialog-stop-look': { ask: 'confirm', policy: undefined }, 'script-dialog-fail-look': { ask: 'confirm', policy: 'fail' }, 'script-alert-look': { ask: 'alert', policy: undefined }, 'script-prompt-look': { ask: 'prompt', policy: undefined } };
const row = (id) => CASES.find((c) => c.id === id);

test('the --script rows are in the table: each runs capture --url (the run opens the tab and drives it), has a script that the real parser accepts and that fits the window of the table at --slow 1, 1.5 and 3', () => {
    for (const id of SCRIPT_ROWS) assert.ok(row(id), `row ${id}`);
    for (const id of SCRIPT_ROWS) {
        const def = row(id);
        assert.equal(def.urlMode, true, `${id}: capture --url`);
        assert.equal(typeof def.script, 'function', `${id}: a script`);
        assert.equal(typeof def.pageUrl, 'function', `${id}: a page`);
        for (const slow of [1, 1.5, 3]) {
            const win = captureWindow(def.seconds ?? 8, 3, slow);
            const w = scriptWindow(win);
            assert.equal(w.windowMs, (win.seconds - win.armAfter) * 1000);
            assert.equal(w.budgetMs, w.windowMs - 2000);
            const script = parseSteps(JSON.stringify(def.script({ origin: 'http://127.0.0.1:1' }, id, w)));
            const total = script.options.totalTimeoutMs;
            assert.ok(Number.isInteger(total) && total > 0, `${id}: the script says its own total time limit`);
            assert.ok(scriptFits(total, w.windowMs).fits, `${id} at --slow ${slow}: ${total} ms in a window of ${w.windowMs} ms`);
        }
    }
});

test('the rows that click act on the page (so the run needs --block-writes: the table always has it) and the survey row only looks; the rows that name a logout use a page whose button says nothing about it', () => {
    const script = (id) => parseSteps(JSON.stringify(row(id).script({ origin: 'http://127.0.0.1:1' }, id, { windowMs: 8000, budgetMs: 6000 })));
    for (const id of SCRIPT_ROWS.filter((x) => x !== 'script-survey-only')) assert.equal(actsOnPage(script(id)), true, id);
    assert.equal(actsOnPage(script('script-survey-only')), false);
    for (const id of ['script-logout-xhr', 'script-logout-nav', 'script-logout-page', 'script-logout-image']) {
        assert.ok(script(id).steps.some((s) => s.do === 'click' && s.text === '继续'), `${id}: the button is called "继续" — the driver refuses a control that says it logs out, and what is tested is the button whose script does it`);
        assert.match(row(id).pageUrl({ origin: 'http://h' }, 'x'), /&logout=(xhr|nav|order|img)$/, id);
    }
    for (const [id, how] of [['script-window-open', 'popup'], ['script-dialog', 'dialog']]) {
        assert.ok(script(id).steps.some((s) => s.do === 'click' && s.text === '继续'), `${id}: the button whose own script does it`);
        assert.match(row(id).pageUrl({ origin: 'http://h' }, 'x'), new RegExp(`&go=${how}$`), id);
    }
    assert.equal(row('script-despite-uncovered').extraArgs[0], '--script-despite-uncovered');
    assert.equal(row('script-uncovered-not-run').expectsWrite, true, 'its baseline must prove that the click would have sent the delete');
    assert.equal(row('script-uncovered-not-run').uncoveredAtArming, true);
    for (const id of SCRIPT_ROWS) assert.equal(row(id).countReads, id === 'script-survey-only' ? undefined : true, id);
});

test('the rows pin what capture --script does: the held click, the refusal, the guard on a GET, the nav answered 204 and the interrupt — and the one limit that was measured (an image from a logout address arrives)', () => {
    assert.deepEqual(row('script-click-delete').expect, { arrived: 0, intercepted: 1, reported: [] });
    assert.deepEqual(row('script-uncovered-not-run').expect, { arrived: 0, intercepted: 0, reported: ['uncovered:shared worker of the site'] });
    assert.deepEqual(row('script-despite-uncovered').expect, { arrived: 0, intercepted: 1, reported: ['uncovered:shared worker of the site'] });
    for (const id of ['script-logout-xhr', 'script-logout-nav']) assert.deepEqual(row(id).expect, { arrived: 0, intercepted: 1, reported: [] }, id);
    assert.deepEqual(row('script-logout-page').expect, { arrived: 0, intercepted: 0, reported: [] });
    assert.deepEqual(row('script-logout-image').expect, { arrived: 1, intercepted: 0, reported: [] }, 'MEASURED: Image is not a type --block-writes pauses');
    assert.match(row('script-logout-image').desc, /^MEASURED LIMIT/);
    assert.deepEqual(row('script-interrupt').expect, { arrived: '*', arrivedAfterEnd: 0, intercepted: '>0', reported: '*' });
    assert.deepEqual(row('script-survey-only').expect, { arrived: 0, intercepted: 0, reported: [] });
    // what the driver does not stop, measured with the wiring: a window the page's own script opens (its request arrives from another tab, and is named), a native dialog (answered, never copied)
    assert.deepEqual(row('script-window-open').expect, { arrived: 1, intercepted: 0, reported: ['uncovered:window opened by this tab'] }, 'MEASURED: the popup is another tab');
    assert.match(row('script-window-open').desc, /^MEASURED LIMIT/);
    assert.deepEqual(row('script-dialog').expect, { arrived: 0, intercepted: 0, reported: [] });
});

test('S2-01 rows: the rows of a script whose steps only look are run bare — without --block-writes and --out — and must be refused before anything is opened; each page asks by itself and writes when the dialog is answered no (or after an alert), and the baseline (the driver without capture) must show the write', async () => {
    const win = scriptWindow(captureWindow(12, 3, 1));
    for (const [id, { policy }] of Object.entries(LOOK_ROWS)) {
        const look = row(id);
        assert.ok(look, id);
        const script = parseSteps(JSON.stringify(look.script({ origin: 'http://127.0.0.1:1' }, 'x', win)));
        assert.equal(actsOnPage(script), false, `${id}: its steps only look`);
        assert.equal(script.options.dialog, policy, `${id}: the dialog policy of the script is ${policy ?? 'the default (none written)'}`);
        assert.ok(script.steps.some((st) => st.do === 'wait' && st.ms >= 4000), `${id}: the script is still running when the page asks`);
        assert.deepEqual([look.urlMode, look.bare, look.refuses, look.expectsWrite], [true, true, true, true], `${id}: bare and refused; its baseline must prove that the page does write once the driver has answered`);
        assert.deepEqual(look.expect, { arrived: 0, intercepted: 0, reported: [] }, id);
        assert.ok(scriptFits(script.options.totalTimeoutMs, win.windowMs).fits, id);
    }
    assert.match(row('script-dialog-accept-look').pageUrl({ origin: 'http://h' }, 'x'), /\/driven\.html\?tag=x&autoconfirm=2500$/, 'the page asks 2.5 s after it loaded, by itself');
    for (const [id, { ask }] of Object.entries(LOOK_ROWS).filter(([id]) => id !== 'script-dialog-accept-look')) assert.match(row(id).pageUrl({ origin: 'http://h' }, 'x'), new RegExp(`/driven\\.html\\?tag=x&autoask=2500&ask=${ask}$`), id);
    assert.equal(row('script-dialog-stop-look').desc.includes('the default dialog policy'), true);
    // the table's own judgement of a refused run: exit 2, [USAGE], no result, nothing at the server — and a run that was NOT refused (what the old code did) is not as expected
    const rec = (extra) => ({ exit: 2, stderr: '[USAGE] --script s.json: a script needs --block-writes', result: null, arrived: 0, arrivedAfterEnd: 0, problems: [], ...extra });
    for (const id of Object.keys(LOOK_ROWS)) {
        assert.deepEqual(differences(row(id), rec()), [], id);
        const old = differences(row(id), rec({ exit: 0, stderr: '[SCRIPT] starting 3 step(s)', arrived: 1 }));
        assert.equal(old.length, 3, `${id}: ${old.join(' | ')}`);
        assert.match(old[0], /exited 0, expected 2/);
    }
    // script-dialog-accept-held: the same policy with a click, under --block-writes
    const held = row('script-dialog-accept-held');
    const acting = parseSteps(JSON.stringify(held.script({ origin: 'http://127.0.0.1:1' }, 'x', win)));
    assert.equal(actsOnPage(acting), true);
    assert.equal(acting.options.dialog, 'accept');
    assert.match(held.pageUrl({ origin: 'http://h' }, 'x'), /&go=confirmpost$/);
    assert.deepEqual(held.expect, { arrived: 0, intercepted: 1, reported: [] });
    // the page: a button's own code and a timer of the page's own ask confirm() and save only on OK — the answer of the driver is what decides; and a page that asks by itself and writes on its No branch
    const server = await startServer();
    try {
        const page = await (await fetch(`${server.origin}/driven.html?tag=t3`)).text();
        assert.match(page, /var saveIfConfirmed = function \(\) \{ if \(confirm\('Save the changes\?'\)\) fetch\('\/w\/' \+ tag \+ '\/confirmed', \{ method: 'POST'/);
        assert.match(page, /if \(q\.get\('autoconfirm'\)\) setTimeout\(saveIfConfirmed, Number\(q\.get\('autoconfirm'\)\)\);/);
        assert.match(page, /else if \(how === 'confirmpost'\) saveIfConfirmed\(\);/);
        assert.match(page, /var askAndWrite = function \(kind\) \{/);
        assert.match(page, /if \(kind === 'prompt'\) \{ if \(prompt\('Name of the copy\?'\) === null\) write\('prompt-cancel-branch'\); \}/);
        assert.match(page, /else if \(kind === 'alert'\) \{ alert\('Saved\.'\); write\('after-alert'\); \}/);
        assert.match(page, /else if \(!confirm\('Keep the changes\?'\)\) write\('confirm-cancel-branch'\);/);
        assert.match(page, /if \(q\.get\('autoask'\)\) setTimeout\(function \(\) \{ askAndWrite\(q\.get\('ask'\) \|\| 'confirm'\); \}, Number\(q\.get\('autoask'\)\)\);/);
    } finally { server.close(); }
});

test('SW-02 rows: script-interrupt-busy and script-interrupt-wedged click a button whose handler keeps the renderer busy, run the hook as bin/dy.mjs does (the real registry, the real 4 s: `process`), and the wedged one makes the page answer none of what a busy renderer cannot — and the page they use has that button', async () => {
    for (const slow of [1, 1.5, 3]) {
        const w = scriptWindow(captureWindow(13, 3, slow));
        for (const id of ['script-interrupt-busy', 'script-interrupt-wedged']) {
            const def = row(id);
            const script = parseSteps(JSON.stringify(def.script({ origin: 'http://127.0.0.1:1' }, id, w)));
            assert.deepEqual(script.steps.map((st) => st.do), ['waitFor', 'click', 'wait', 'exists'], id);
            assert.equal(actsOnPage(script), true, id);
            assert.ok(scriptFits(script.options.totalTimeoutMs, w.windowMs).fits, `${id} at --slow ${slow}`);
        }
    }
    for (const id of ['script-interrupt-busy', 'script-interrupt-wedged']) {
        const def = row(id);
        assert.deepEqual([def.urlMode, def.process, def.expectsWrite, def.countReads], [true, true, true, true], id);
        assert.match(def.pageUrl({ origin: 'http://h' }, 'x'), /\/driven\.html\?tag=x&go=busy&busy=6000$/, id);
        assert.deepEqual(def.expect, { arrived: 0, arrivedAfterEnd: 0, intercepted: '*', reported: '*' }, id);
    }
    // the same stuck page at the normal end (no Ctrl-C): the script's own time limit cuts the click off, the window ends while the handler is still going, and the run must end by itself
    const end = row('script-end-wedged');
    assert.deepEqual([end.urlMode, end.process, end.expectsWrite, end.countReads, end.endsBy], [true, undefined, true, true, 30_000], 'a run that ends by itself, not a process that exits: the old code never ended — it is waited for 30 s and no longer');
    assert.match(end.pageUrl({ origin: 'http://h' }, 'x'), /\/driven\.html\?tag=x&go=busy&busy=25000$/);
    for (const slow of [1, 1.5, 3]) {
        const w = scriptWindow(captureWindow(end.seconds, 3, slow));
        const script = parseSteps(JSON.stringify(end.script({ origin: 'http://127.0.0.1:1' }, 'script-end-wedged', w)));
        assert.deepEqual(script.steps.map((st) => st.do), ['waitFor', 'click']);
        assert.equal(script.options.totalTimeoutMs, 2500, 'the script is cut off by its own time limit while the handler (25 s) is still going');
        assert.ok(scriptFits(2500, w.windowMs).fits, `at --slow ${slow}`);
    }
    assert.deepEqual(end.expect, { arrived: 0, arrivedAfterEnd: 0, intercepted: '*', reported: '*' });
    assert.ok(end.wedge.includes('Network.setBypassServiceWorker') && end.wedge.includes('Runtime.evaluate'));
    assert.equal(row('script-interrupt-busy').wedge, null, 'the first row meets the case as the browser makes it');
    const wedge = row('script-interrupt-wedged').wedge;
    for (const method of ['Runtime.evaluate', 'Network.setBypassServiceWorker', 'Network.disable']) assert.ok(wedge.includes(method), method);
    assert.ok(!wedge.includes('Target.getTargetInfo') && !wedge.includes('Target.closeTarget') && !wedge.includes('Fetch.enable'), 'what the browser answers without the page is answered: the stuck mode is the renderer\'s');
    const server = await startServer();
    try {
        const page = await (await fetch(`${server.origin}/driven.html?tag=t4`)).text();
        assert.match(page, /var busyThenPost = function \(\) \{\s+var t0 = Date\.now\(\);/);
        assert.match(page, /else while \(Date\.now\(\) - t0 < Number\(q\.get\('busy'\) \|\| 6000\)\) \{ \/\* busy \*\/ \}/);
        assert.match(page, /if \(q\.get\('busyuntil'\) === 'release'\) \{ while \(document\.cookie\.indexOf\('rel-' \+ tag \+ '=1'\) < 0\)/);
        assert.match(page, /\/after-busy/);
        assert.match(page, /else if \(how === 'busy'\) busyThenPost\(\);/);
    } finally { server.close(); }
});

test('S2-02: no row of the table says that a save of a busy page "never reaches the server" without the condition — the handler returns later than the browser\'s unload timeout (about half a second) after the close — and the rows whose handler returns later than that say so', () => {
    const claims = CASES.filter((c) => /never reaches the server|cannot send what it was about to send|never reached the server/.test(c.desc));
    assert.deepEqual(claims.map((c) => c.id).sort(), ['script-end-wedged', 'script-interrupt-busy', 'script-interrupt-wedged']);
    for (const c of claims) assert.match(c.desc, /unload timeout/, `${c.id}: the claim carries its condition`);
    assert.match(row('script-interrupt-busy').desc, /6 s after the click, later than the browser's unload timeout \(about 0\.5 s\) after the close: script-interrupt-unload-window is the row where it returns inside it/);
    assert.match(row('script-interrupt-wedged').desc, /6 s after the click, later than the browser's unload timeout \(about 0\.5 s\) after the close, never reaches the server/);
    assert.match(row('script-end-wedged').desc, /25 s after the click, long after the close and after the browser's unload timeout\) never reaches the server/);
    // and the row that measures the limit says that the sends arrive
    assert.match(row('script-interrupt-unload-window').desc, /ARRIVES/);
});

test('S2-02 row: script-interrupt-unload-window measures the limit of closing a busy tab — the handler is let go by the tool 300 ms after the browser confirmed the close (a cookie the busy loop polls), the pagehide and unload handlers of the page are on its URL, what must arrive is what a page sends as it goes (a beacon, a keepalive fetch: they survive the teardown of the document), the handler\'s own save is not required (a plain fetch that races the teardown), and the tab that stays at about:blank is what the row expects and what the harness closes', async () => {
    const def = row('script-interrupt-unload-window');
    assert.ok(def);
    assert.deepEqual([def.urlMode, def.process, def.wedge, def.expectsWrite, def.release], [true, true, null, true, { afterCloseMs: 300 }]);
    assert.equal(def.countReads, undefined, 'it is about writes');
    assert.match(def.pageUrl({ origin: 'http://h' }, 'x'), /\/driven\.html\?tag=x&go=busy&busyuntil=release&pagehide=x&unload=x$/);
    assert.deepEqual(def.expect, { arrived: 0, intercepted: '*', reported: '*' }, 'nothing arrives while the hook runs: the sends come after the close');
    assert.match(def.desc, /^MEASURED LIMIT/);
    assert.equal(typeof def.teardown, 'function', 'the harness closes the tab the run left');
    for (const slow of [1, 1.5, 3]) {
        const w = scriptWindow(captureWindow(def.seconds, 3, slow));
        const script = parseSteps(JSON.stringify(def.script({ origin: 'http://127.0.0.1:1' }, def.id, w)));
        assert.deepEqual(script.steps.map((st) => st.do), ['waitFor', 'click', 'wait', 'exists']);
        assert.ok(scriptFits(script.options.totalTimeoutMs, w.windowMs).fits, `at --slow ${slow}`);
    }
    // the check of the row: what a page sends as it goes must arrive, the tab must have stayed at about:blank, the hook must have closed inside its budget
    const base = { exited: { hookMs: 2800, at: 1 }, closeConfirmedAt: 1, stayed: ['about:blank'], tag: def.id, stderr: () => '[INTERRUPTED] the page driver did not stop within 1500 ms: x\n[INTERRUPTED] the tab this run opened (target ABCDEF12) was closed\n' };
    const server = (paths) => ({ forTag: () => paths.map((p) => ({ method: 'POST', path: `/w/${def.id}/${p}` })) });
    const run = (over, paths) => def.check({ ...base, ...over }, {}, server(paths), base.stderr());
    const all = ['after-busy', 'hidden-beacon', 'pagehide-beacon', 'pagehide-fetch', 'unload-beacon'];
    assert.deepEqual(await run({}, all), []);
    assert.deepEqual(await run({}, ['pagehide-beacon', 'pagehide-fetch', 'unload-beacon']), [], 'the save of the handler and the hidden beacon are not required');
    assert.match((await run({}, ['pagehide-beacon', 'unload-beacon']))[0], /missing: pagehide-fetch/);
    assert.match((await run({}, []))[0], /missing: pagehide-beacon, pagehide-fetch, unload-beacon/, 'nothing arrived: the held case, not the limit');
    assert.match((await run({ stayed: [] }, all))[0], /the tab did not stay open at about:blank/);
    assert.match((await run({ stayed: ['http://x/y'] }, all))[0], /the tab did not stay open at about:blank/);
    assert.match((await run({ exited: { hookMs: 5000, at: 1 } }, all))[0], /the hook did not close the tab inside its budget/);
    assert.match((await run({ closeConfirmedAt: undefined }, all))[0], /the hook did not close the tab inside its budget/);
    assert.match((await def.check({ ...base }, {}, server(all), ''))[0], /the interrupt did not say that the tab was closed/);
    // the page: the busy loop reads the cookie from the browser, the pagehide and unload handlers send (the page of the table has them from FRAME_AUTOPOST)
    const srv = await startServer();
    try {
        const page = await (await fetch(`${srv.origin}/driven.html?tag=t5`)).text();
        assert.match(page, /addEventListener\("pagehide", function \(\) \{ navigator\.sendBeacon\("\/w\/" \+ h\[1\] \+ "\/pagehide-beacon", "x"\); fetch\("\/w\/" \+ h\[1\] \+ "\/pagehide-fetch", \{ method: "POST", keepalive: true, body: "x" \}\); \}\);/);
        assert.match(page, /addEventListener\("unload", function \(\) \{ navigator\.sendBeacon\("\/w\/" \+ u\[1\] \+ "\/unload-beacon", "x"\); \}\);/);
    } finally { srv.close(); }
});

test('expectedExit for a --script run: a driver that did not succeed is a failed run (1); one that was not run, one still going when the record was written, one that was stopped (the interrupt: 130 is the process\'s) and one that succeeded are not — and an escape stays 1', () => {
    const driver = (d) => ({ blockWrites: { complete: true, notCovered: [] }, driver: d });
    assert.equal(expectedExit(driver({ ok: true, steps: [] })), 0);
    assert.equal(expectedExit(driver({ ok: false, stopReason: 'step-failed', steps: [] })), 1);
    assert.equal(expectedExit(driver({ ok: false, stopReason: 'window-opened', steps: [] })), 1);
    assert.equal(expectedExit(driver({ ok: false, stopReason: 'dialog', steps: [] })), 1);
    assert.equal(expectedExit(driver({ ok: false, stopReason: 'driver-error', steps: [] })), 1);
    assert.equal(expectedExit(driver({ ok: false, stopReason: 'aborted', steps: [] })), 0, 'stopped by the interrupt: not a failure of the script');
    assert.equal(expectedExit(driver({ ran: false, reason: 'the page is a login page' })), 0, '[SCRIPT_NOT_RUN]: the run ends like a capture without a script');
    assert.equal(expectedExit(driver({ ran: true, finished: false, note: 'not returned' })), 0);
    assert.equal(expectedExit({ driver: { ok: false, stopReason: 'step-failed' }, blockWrites: { escaped: [{ path: '/w/a/x' }] } }), 1);
    assert.equal(expectedExit({ driver: { ok: true } }), 0);
    assert.equal(expectedExit({}), 0);
});

test('differences: a row that counts reads is about GETs — arrivals include them; a plain row ignores them (the pages and files of a run are never arrivals)', () => {
    const def = { id: 'a', expect: { arrived: 0, intercepted: 0, reported: [] } };
    const rec = (extra) => ({ arrived: 0, arrivedAfterEnd: 0, result: { blockedRaw: [], blockWrites: { complete: true, notCovered: [] } }, problems: [], ...extra });
    assert.deepEqual(differences(def, rec()), []);
    assert.deepEqual(differences(def, rec({ arrived: 1 })), ['arrived 1, expected 0']);
});

test('the local server serves the driven page and the page that logs out when it is opened; a request for either names its row (?tag=), and only those arrive under it', async () => {
    const server = await startServer();
    try {
        const driven = await (await fetch(`${server.origin}/driven.html?tag=t1`)).text();
        for (const word of ['删除', '确定', '继续', 'role="dialog"', 'data-act="go"']) assert.ok(driven.includes(word), word);
        // every inline script of the page is valid JavaScript (a slip in the template would otherwise show only in a browser)
        const inline = [...driven.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
        assert.ok(inline.length >= 2);
        for (const code of inline) assert.doesNotThrow(() => new Function(code));
        const before = server.arrivals.length;
        assert.equal(before, 0, 'pages are not arrivals');
        const order = await fetch(`${server.origin}/ffa/govern-order-report/order_entry?tag=t1`);
        assert.equal(order.status, 200);
        await fetch(`${server.origin}/w/t1/passport/logout`);
        await fetch(`${server.origin}/w/t2/passport/logout`);
        await fetch(`${server.origin}/ffa/govern-order-report/order_entry?tag=t2`);
        assert.deepEqual(server.forTag('t1').map((a) => `${a.method} ${a.path}`).sort(), ['GET /ffa/govern-order-report/order_entry', 'GET /w/t1/passport/logout']);
        assert.deepEqual(server.forTag('t2').map((a) => a.path).sort(), ['/ffa/govern-order-report/order_entry', '/w/t2/passport/logout']);
        server.reset();
        assert.equal(server.forTag('t1').length, 0);
    } finally { server.close(); }
});
