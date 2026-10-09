import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main } from '../src/cli.mjs';
import { fetchPatterns, outProblem, pauseAction, reconcileWrites } from '../src/commands/capture.mjs';
import { URL_, runCapture } from './capture-helpers.mjs';

// The page and its requests are stand-ins: a fake connection collects the commands capture sends and lets the test emit the
// browser's events; a fake sleep advances the script instead of waiting. Every url, id and body here is made up.
const OUT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-capture-'));

function fakePage() {
    const handlers = new Map();
    const sent = [];
    const conn = {
        on: (event, fn) => { handlers.set(event, fn); return () => handlers.delete(event); },
        async send(method, params) { sent.push({ method, params }); return {}; },
        close() {},
    };
    const emit = (event, params) => handlers.get(event)?.(params);
    const transport = { conn, async connect() { return this; }, close() {}, async closeCreatedTab() {} };
    return { transport, sent, emit, conn, calls: (m) => sent.filter((s) => s.method === m) };
}
const will = (id, method, url, extra = {}) => ({ requestId: id, type: 'XHR', request: { method, url, headers: {}, ...extra } });
const paused = (netId, method, url, extra = {}) => ({ requestId: `fetch-${netId}`, networkId: netId, resourceType: 'XHR', request: { method, url, headers: { Cookie: 'SECRET-COOKIE' }, ...extra } });

async function capture(argv, script) {
    const page = fakePage();
    const out = [];
    const err = [];
    let step = 0;
    const file = path.join(OUT_DIR, `out-${Math.random().toString(36).slice(2)}.json`);
    const code = await main(['capture', '--site', 'fxg', '--out', file, ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {},
        makeTransport: () => page.transport,
        sleep: async (ms) => { await script[step]?.(page, ms); step += 1; },
    });
    return { code, err: err.join(''), page, result: fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null, sleeps: step };
}

test('fetchPatterns: the --block texts always (glob characters escaped), every write type only once armed', () => {
    assert.deepEqual(fetchPatterns({ blocks: ['a*b'] }), [{ urlPattern: '*a\\*b*', requestStage: 'Request' }]);
    assert.deepEqual(fetchPatterns({}), []);
    const armed = fetchPatterns({ blocks: ['x'], armed: true });
    assert.deepEqual(armed[0], { urlPattern: '*x*', requestStage: 'Request' });
    assert.deepEqual(armed.slice(1).map((p) => p.resourceType), ['XHR', 'Fetch', 'Ping', 'Other', 'Document', 'CSPViolationReport']);
    assert.ok(armed.slice(1).every((p) => p.urlPattern === '*' && p.requestStage === 'Request'));
});

test('pauseAction: a matching --block text fails whatever the method; a write fails only when armed; a read always goes on', () => {
    const u = 'https://fxg.jinritemai.com/a/b';
    assert.deepEqual(pauseAction({ method: 'GET', url: `${u}/modifySku`, blocks: ['modifySku'] }), { action: 'fail', reason: 'pattern', pattern: 'modifySku' });
    assert.equal(pauseAction({ method: 'POST', url: u, writesArmed: false }).action, 'continue', 'not armed: a write goes on');
    assert.deepEqual(pauseAction({ method: 'POST', url: u, writesArmed: true }), { action: 'fail', reason: 'write', pattern: null });
    for (const m of ['PUT', 'DELETE', 'PATCH']) assert.equal(pauseAction({ method: m, url: u, writesArmed: true }).action, 'fail', m);
    for (const m of ['GET', 'HEAD', 'OPTIONS']) assert.equal(pauseAction({ method: m, url: u, writesArmed: true }).action, 'continue', m);
});

test('reconcileWrites: a non-GET request the network layer saw and the interception layer never paused left the browser — before arming or escaped after', () => {
    const seen = [
        { requestId: 'a', armed: false, pattern: null }, { requestId: 'b', armed: true, pattern: null },
        { requestId: 'c', armed: true, pattern: null }, { requestId: 'd', armed: false, pattern: 'text' },
    ];
    const r = reconcileWrites(seen, new Set(['c']));
    assert.deepEqual(r.beforeArming.map((w) => w.requestId), ['a']);
    assert.deepEqual(r.escaped.map((w) => w.requestId), ['b', 'd'], 'armed and not paused, or matching a --block text and not paused');
});

test('--block-writes: nothing is intercepted until armed; then every non-GET is recorded in full and failed, reads go on, and what escaped is listed', async () => {
    const r = await capture(['--block-writes', '--seconds', '5', '--arm-after', '2'], [
        // before arming: the page loads and sends its own tracking POST and a GET
        async (page, ms) => {
            assert.equal(ms, 2000);
            page.emit('Network.requestWillBeSent', will('n1', 'POST', 'https://fxg.jinritemai.com/track/beacon', { postData: '{"e":1}' }));
            page.emit('Network.requestWillBeSent', will('n1b', 'GET', 'https://fxg.jinritemai.com/list'));
            assert.equal(page.calls('Fetch.enable').length, 0, 'not armed yet: nothing is intercepted while the page loads');
        },
        // after arming: the operator saves — a write, a read, and a write the interception layer never sees
        async (page, ms) => {
            assert.equal(ms, 3000);
            const enable = page.calls('Fetch.enable');
            assert.equal(enable.length, 1);
            assert.deepEqual(enable[0].params.patterns.map((p) => p.resourceType), ['XHR', 'Fetch', 'Ping', 'Other', 'Document', 'CSPViolationReport']);
            page.emit('Network.requestWillBeSent', will('n2', 'POST', 'https://fxg.jinritemai.com/stock/update?x=1', { postData: '{"sku":1,"stock":25}' }));
            page.emit('Fetch.requestPaused', paused('n2', 'POST', 'https://fxg.jinritemai.com/stock/update?x=1', { postData: '{"sku":1,"stock":25}' }));
            page.emit('Network.requestWillBeSent', will('n3', 'GET', 'https://fxg.jinritemai.com/stock/read'));
            page.emit('Fetch.requestPaused', paused('n3', 'GET', 'https://fxg.jinritemai.com/stock/read'));
            page.emit('Network.requestWillBeSent', will('n4', 'POST', 'https://fxg.jinritemai.com/stock/other', { postData: '{}' }));
        },
    ]);
    assert.equal(r.code, 1, `a non-GET request escaped after arming, so the guarantee did not hold: exit 1 (${r.err})`);
    assert.equal(r.sleeps, 2);
    const { page, result } = r;
    assert.deepEqual(page.calls('Fetch.failRequest').map((c) => c.params.requestId), ['fetch-n2'], 'only the write was failed');
    assert.deepEqual(page.calls('Fetch.continueRequest').map((c) => c.params.requestId), ['fetch-n3'], 'the read was let go on');
    assert.equal(page.calls('Fetch.disable').length, 1);
    assert.equal(result.blockedRaw.length, 1);
    assert.equal(result.blockedRaw[0].postData, '{"sku":1,"stock":25}');
    assert.equal(result.blockedRaw[0].reason, 'write');
    assert.match(result.blockedRaw[0].headers.Cookie, /dropped/, 'credential values never survive');
    assert.doesNotMatch(JSON.stringify(result), /SECRET-COOKIE/);
    assert.equal(result.blockWrites.armed, true);
    assert.equal(result.blockWrites.interceptedWrites, 1);
    assert.deepEqual(result.blockWrites.beforeArming.map((g) => g.path), ['/track/beacon']);
    assert.deepEqual(result.blockWrites.escaped.map((g) => g.path), ['/stock/other'], 'a non-GET request after arming that was never paused is an escape');
    assert.deepEqual(result.blockWrites.escaped.map((g) => g.via), [['page']]);
    assert.deepEqual(result.blockWrites.beforeArming.map((g) => g.via), [['page']]);
    assert.deepEqual(result.notBlocked.map((g) => g.path).sort(), ['/stock/other', '/track/beacon']);
    assert.match(r.err, /\[ARMED\] after 2s/);
    assert.match(r.err, /\[ESCAPED\] 1 non-GET request\(s\).*NOT stopped by this run/);
    // S26: [NOT_BLOCKED] names what went out before arming (method, host, path) so that a business write among the page's tracking is not lost in a count
    assert.match(r.err, /\[NOT_BLOCKED\] 2 non-GET request\(s\) from this tab went out \(1 before arming: POST fxg\.jinritemai\.com\/track\/beacon; 0 after the window closed; 1 escaped\)/);
    assert.match(r.err, /\[BLOCKED\] POST .*\/stock\/update — recorded and failed/);
});

test('--block-writes together with --block: the texts are watched from the start, re-listed when the writes are armed', async () => {
    const r = await capture(['--block-writes', '--block', 'modifySku', '--seconds', '4', '--arm-after', '1'], [
        async (page) => {
            const enable = page.calls('Fetch.enable');
            assert.equal(enable.length, 1, 'the --block text is watched before arming');
            assert.deepEqual(enable[0].params.patterns, [{ urlPattern: '*modifySku*', requestStage: 'Request' }]);
            page.emit('Network.requestWillBeSent', will('m1', 'GET', 'https://fxg.jinritemai.com/x/modifySku'));
            page.emit('Fetch.requestPaused', paused('m1', 'GET', 'https://fxg.jinritemai.com/x/modifySku'));
        },
        async (page) => {
            const enable = page.calls('Fetch.enable');
            assert.equal(enable.length, 2);
            assert.equal(enable[1].params.patterns[0].urlPattern, '*modifySku*');
            assert.equal(enable[1].params.patterns.length, 7);
        },
    ]);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.page.calls('Fetch.failRequest').map((c) => c.params.requestId), ['fetch-m1'], 'a matching text fails even a GET, armed or not');
    assert.equal(r.result.blockedRaw[0].reason, 'pattern');
    assert.equal(r.result.blockedRaw[0].pattern, 'modifySku');
});

test('plain --block is what it was: watched from the start, a matching request is failed, a non-matching non-GET is listed as notBlocked', async () => {
    const r = await capture(['--block', 'modifySku', '--seconds', '3'], [
        async (page, ms) => {
            assert.equal(ms, 3000, 'one wait, no arming');
            assert.equal(page.calls('Fetch.enable').length, 1);
            page.emit('Network.requestWillBeSent', will('p1', 'POST', 'https://fxg.jinritemai.com/a/modifySku', { postData: '{"s":1}' }));
            page.emit('Fetch.requestPaused', paused('p1', 'POST', 'https://fxg.jinritemai.com/a/modifySku', { postData: '{"s":1}' }));
            page.emit('Network.requestWillBeSent', will('p2', 'POST', 'https://fxg.jinritemai.com/a/other', { postData: '{}' }));
        },
    ]);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.result.blockedRaw.length, 1);
    assert.equal(r.result.blockedRaw[0].pattern, 'modifySku');
    assert.deepEqual(r.result.notBlocked.map((g) => g.path), ['/a/other']);
    assert.equal(r.result.blockWrites, undefined);
    assert.match(r.err, /\[NOT_BLOCKED\] 1 non-GET request/);
    assert.match(r.err, /\(1 not matching --block: POST fxg\.jinritemai\.com\/a\/other; 0 after the window closed; 0 escaped\)/, 'plain --block does not say "before arming": there is no arming');
});

test('without --block or --block-writes nothing is intercepted (Fetch is never enabled)', async () => {
    const r = await capture(['--seconds', '2'], [async (page) => { page.emit('Network.requestWillBeSent', will('q1', 'POST', 'https://fxg.jinritemai.com/a', { postData: '{}' })); }]);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.page.calls('Fetch.enable').length, 0);
    assert.equal(r.page.calls('Fetch.disable').length, 0);
    assert.equal(r.result.notBlocked, undefined);
});

test('usage errors come before the browser is touched: --block-writes needs --out, --arm-after goes with it and must be less than --seconds', async () => {
    const run = async (argv) => {
        let touched = false;
        const code = await main(['capture', '--site', 'fxg', ...argv], { stdout: { write() {} }, stderr: { write() {} }, env: {}, makeTransport: () => { touched = true; return fakePage().transport; } });
        return { code, touched };
    };
    const out = path.join(OUT_DIR, 'x.json');
    for (const argv of [['--block-writes'], ['--block-writes', '--out', out, '--arm-after', '0'], ['--block-writes', '--out', out, '--arm-after', 'abc'], ['--block-writes', '--out', out, '--seconds', '10', '--arm-after', '10'], ['--arm-after', '5', '--out', out],
        // F3 of the safety review: --reload with --block-writes (the reload would come before anything is intercepted), also with --url and with --block
        ['--block-writes', '--out', out, '--reload'], ['--block-writes', '--out', out, '--reload', '--block', 'modifySku'], ['--block-writes', '--out', out, '--url', '/a/b', '--reload']]) {
        const r = await run(argv);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(r.touched, false, argv.join(' '));
    }
});

test('F3: --reload with --block-writes is refused, and says why and what to do instead — Page.reload re-sends the form POST a tab shows the result of, and nothing is intercepted yet', async () => {
    const err = [];
    let touched = false;
    const code = await main(['capture', '--site', 'fxg', '--block-writes', '--reload', '--out', path.join(OUT_DIR, 'x.json')], { stdout: { write() {} }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: () => { touched = true; return fakePage().transport; } });
    assert.equal(code, 2);
    assert.equal(touched, false);
    const said = err.join('');
    assert.match(said, /\[USAGE\] --reload cannot go with --block-writes: Page\.reload re-sends a form POST that the tab shows the result of, without asking, and nothing is intercepted until \[ARMED\]/);
    assert.match(said, /hint: Reload the page yourself before the run, or let --url open a fresh tab \(it starts with a GET\); for a path you know, --block <text> with --reload stops that path while the page reloads\./);
});

test('F3: --reload on its own still reloads the tab (Page.reload is sent), and with --block the matching requests are intercepted BEFORE it: Fetch.enable comes first', async () => {
    const plain = await capture(['--reload', '--seconds', '2'], [async () => {}]);
    assert.equal(plain.code, 0, plain.err);
    assert.equal(plain.page.calls('Page.reload').length, 1);
    assert.match(plain.err, /recording 2s of XHR\/Fetch requests on the 抖店 tab \(reloaded\); operate the page now/);
    const blocking = await capture(['--reload', '--block', 'modifySku', '--seconds', '2'], [async () => {}]);
    assert.equal(blocking.code, 0, blocking.err);
    const methods = blocking.page.sent.map((c) => c.method);
    assert.ok(methods.indexOf('Fetch.enable') >= 0 && methods.indexOf('Fetch.enable') < methods.indexOf('Page.reload'), `the texts are intercepted before the reload: ${methods.join(', ')}`);
    assert.deepEqual(blocking.page.sent.find((c) => c.method === 'Fetch.enable').params.patterns, [{ urlPattern: '*modifySku*', requestStage: 'Request' }]);
});

test('F3: the help of --reload says that a reload re-sends a form POST the tab shows the result of, and that --block-writes refuses it', async () => {
    const { help } = await import('../src/commands/capture.mjs');
    const line = help.slice(help.indexOf('  --reload'), help.indexOf('  --url')).replace(/\s+/g, ' ');
    assert.ok(line.includes('reload the tab first, to capture what the page loads by itself.'), line);
    assert.ok(line.includes('A tab that shows the result of a form POST sends that POST again when it is reloaded (Chrome asks no question): use --reload on a page that was loaded with GET.'), line);
    assert.ok(line.includes('Not with --block-writes: it is refused (the reload comes before anything is intercepted).'), line);
});

test('plain --block keeps the same promise, and says when it did not hold: a matching request that was never paused is an escape, one that could not be failed is released, a lost connection is said — exit 1 in each; a normal run exits 0', async () => {
    const argv = ['--block', 'modifySku', '--seconds', '3'];
    const normal = await runCapture(argv, [async (page) => { page.pageSends('n1', 'POST', URL_('/a/modifySku'), { extra: { postData: '{}' } }); await page.wait(20); }]);
    assert.equal(normal.code, 0, normal.err);
    assert.equal(normal.result.blockedRaw[0].answered, true);
    assert.equal(normal.result.blockWrites, undefined);
    assert.match(normal.err, /\[BLOCKED\] POST https:\/\/fxg\.jinritemai\.com\/a\/modifySku — recorded and failed, nothing sent to the platform/);

    const escaped = await runCapture(argv, [async (page) => { page.pageSends('e1', 'POST', URL_('/a/modifySku'), { noPause: true, extra: { postData: '{}' } }); await page.wait(20); }]);
    assert.equal(escaped.code, 1);
    assert.deepEqual(escaped.result.notBlocked.map((g) => g.path), ['/a/modifySku']);
    assert.match(escaped.err, /\[ESCAPED\] 1 non-GET request\(s\)/);

    const released = await runCapture(argv, [async (page) => { page.chrome.failFor.add('fetch-r1'); page.pageSends('r1', 'POST', URL_('/a/modifySku'), { extra: { postData: '{}' } }); await page.wait(20); }]);
    assert.equal(released.code, 1);
    assert.equal(released.result.blockedRaw[0].answered, false);
    assert.deepEqual(released.result.notBlocked.map((g) => g.path), ['/a/modifySku'], 'a request that could not be failed left the browser: it is listed with the others');
    assert.match(released.err, /\[RELEASED\] POST https:\/\/fxg\.jinritemai\.com\/a\/modifySku — could not be failed/);
    assert.doesNotMatch(released.err, /\[BLOCKED\]/);

    const lost = await runCapture(argv, [async (page) => { page.closeWs(); }]);
    assert.equal(lost.code, 1);
    assert.match(lost.err, /\[CONNECTION_LOST\]/);
    assert.equal(lost.result.blockWrites, undefined);
});

test('an --out that cannot be written is refused before the browser is touched (the result is written only when the command ends; a failure then would lose what was recorded)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-out-check-'));
    try {
        assert.equal(outProblem(path.join(dir, 'new.json')), null);
        assert.equal(outProblem(dir), 'is a directory');
        assert.equal(outProblem(path.join(dir, 'no', 'such', 'dir', 'x.json')), 'its directory does not exist');
        fs.writeFileSync(path.join(dir, 'exists.json'), '{}');
        assert.equal(outProblem(path.join(dir, 'exists.json')), null, 'an existing file is overwritten');
        fs.chmodSync(path.join(dir, 'exists.json'), 0o444);
        if (process.getuid?.() !== 0) assert.equal(outProblem(path.join(dir, 'exists.json')), 'is not writable');
        for (const argv of [['--block-writes', '--out', dir], ['--block-writes', '--out', path.join(dir, 'no', 'x.json')], ['--block', 'modifySku', '--out', dir], ['--seconds', '2', '--out', path.join(dir, 'no', 'x.json')]]) {
            let touched = false;
            const err = [];
            const code = await main(['capture', '--site', 'fxg', ...argv], { stdout: { write() {} }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: () => { touched = true; return fakePage().transport; } });
            assert.equal(code, 2, argv.join(' '));
            assert.equal(touched, false, `${argv.join(' ')}: the browser was not touched`);
            assert.match(err.join(''), /--out .*(is a directory|its directory does not exist)/);
        }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
