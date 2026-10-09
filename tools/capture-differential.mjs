#!/usr/bin/env node
// tools/capture-differential.mjs — the same scenarios of `capture` WITHOUT --script, run on the fake DevTools of a tree (the capture tests' model of Chrome, test/capture-helpers.mjs) and printed as
// normalised JSON: the exit code, every line the terminal got, the result file, the commands sent to the page and the waits of each run. Run it on an export of an older commit and on an export of
// the work, and diff the two outputs: a change that must not touch a run without --script (the page driver's wiring did not) leaves them byte-identical.
//
//   git archive <older commit> | tar -x -C /tmp/old            git archive HEAD | tar -x -C /tmp/new
//   node --import /tmp/old/test/hermetic.mjs tools/capture-differential.mjs /tmp/old > /tmp/old.json      # the tool is read from where it is; the tree is the one whose src/ and test/ run
//   node --import /tmp/new/test/hermetic.mjs tools/capture-differential.mjs /tmp/new > /tmp/new.json
//   diff /tmp/old.json /tmp/new.json                # only what the change was meant to touch (`dy capture --help`, when it adds an option) may differ
//
// It opens no browser and no network (a stand-in for the page), writes only to the temp directory, and never touches the repository.

import path from 'node:path';
import { pathToFileURL } from 'node:url';

const WRITE = { postData: '{"sku":1}' };
const ARM = ['--block-writes', '--seconds', '6', '--arm-after', '1'];

/** Run every scenario against `tree` (a directory with src/ and test/); resolves the list of normalised records. */
export async function run(tree) {
    // (the waits of capture are unref'd timers: a scenario in which the page answers nothing — a navigation that is never answered — would leave nothing to keep this process alive, and Node ends it with exit 13)
    const alive = setInterval(() => {}, 1 << 30);
    try { return await runScenarios(tree); } finally { clearInterval(alive); }
}

async function runScenarios(tree) {
    const root = path.resolve(tree);
    const { main } = await import(pathToFileURL(path.join(root, 'src/cli.mjs')).href);
    const { miniChrome, fakePage, runCapture, URL_, TAB, LOCK_DIR, OUT_DIR } = await import(pathToFileURL(path.join(root, 'test/capture-helpers.mjs')).href);
    const norm = (text) => String(text ?? '')
        .replaceAll(OUT_DIR, '<OUT_DIR>').replaceAll(LOCK_DIR, '<LOCK_DIR>')
        .replace(/<OUT_DIR>\/out-[a-z0-9]+\.json/g, '<OUT_FILE>')
        .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g, '<ISO>')
        .replace(/pid \d+/g, 'pid <N>').replace(/"pid": \d+/g, '"pid": <N>')
        .replace(/dy-capture-recovered-\d+-\d+\.json/g, 'dy-capture-recovered-<N>.json')
        .replace(/did not answer within \d+ ms/g, 'did not answer within <N> ms'); // (what is left of the time to leave a page: it depends on how long the steps before took)
    const tab = { tab: { targetId: TAB, href: URL_('/a/b') } };
    const out = [];
    const record = async (name, fn) => {
        const r = await fn();
        out.push({
            name, code: r.code, err: norm(r.err), sleeps: r.sleeps,
            result: r.result ? JSON.parse(norm(JSON.stringify(r.result))) : null,
            sent: r.page?.sent?.map((s) => ({ m: s.method, p: JSON.parse(norm(JSON.stringify(s.params ?? {}))), ...(s.sessionId ? { s: s.sessionId } : {}) })) ?? null,
        });
    };
    await record('plain', () => runCapture(['--seconds', '2'], [async (p) => { p.pageSends('r1', 'GET', URL_('/x/list'), { noPause: true }); await p.wait(10); }]));
    await record('plain-all-types', () => runCapture(['--seconds', '2', '--all-types', '--filter', '/x/'], [async (p) => { p.pageSends('r1', 'GET', URL_('/x/list'), { noPause: true }); p.pageSends('r2', 'POST', URL_('/x/save'), { noPause: true, extra: WRITE }); await p.wait(10); }]));
    await record('block-pattern', () => runCapture(['--block', 'modifySku', '--seconds', '3'], [async (p) => { p.pageSends('w1', 'POST', URL_('/a/modifySku'), { extra: WRITE }); p.pageSends('w2', 'POST', URL_('/a/other'), { noPause: true, extra: WRITE }); await p.wait(20); }]));
    await record('block-writes-basic', () => runCapture(ARM, [async () => {}, async (p) => {
        p.pageSends('w1', 'POST', URL_('/stock/update'), { extra: WRITE });
        p.pageSends('r1', 'GET', URL_('/stock/list'));
        p.pageSends('l1', 'GET', URL_('/passport/web/logout/'));
        p.pageSends('f1', 'POST', URL_('/form/save'), { type: 'Document', fetchType: 'Document' });
        p.pageSends('b1', 'POST', URL_('/beacon'), { type: 'Ping', fetchType: 'Ping' });
        await p.wait(30);
    }]));
    await record('block-writes-escape', () => runCapture(ARM, [async () => {}, async (p) => { p.pageSends('e1', 'POST', URL_('/stock/update'), { noPause: true, extra: WRITE }); await p.wait(20); }]));
    await record('block-writes-shared-worker', () => runCapture(ARM, [async () => {}, async () => {}], { targetInfos: [{ targetId: 'SHARED1', type: 'shared_worker', url: URL_('/shared.js') }] }));
    await record('block-writes-controller', () => runCapture(ARM, [async () => {}, async () => {}], { controller: URL_('/sw.js') }));
    await record('block-writes-websocket', () => runCapture(ARM, [async (p) => { p.emitEvent('Network.webSocketCreated', { requestId: 'ws1', url: 'wss://fxg.jinritemai.com/hb' }); await p.wait(10); }, async (p) => { p.emitEvent('Network.webSocketFrameSent', { requestId: 'ws1', response: { opcode: 1, payloadData: 'hello' } }); await p.wait(10); }]));
    await record('block-writes-url', () => runCapture(['--url', '/a/b', ...ARM], [async () => {}, async (p) => { p.pageSends('w1', 'POST', URL_('/stock/update'), { extra: WRITE }); await p.wait(30); }], { page: miniChrome(tab) }));
    await record('block-writes-url-keep-tab', () => runCapture(['--url', '/a/b', '--keep-tab', ...ARM], [async () => {}, async (p) => { p.pageSends('w1', 'POST', URL_('/stock/update'), { extra: WRITE }); await p.wait(30); }], { page: miniChrome(tab) }));
    await record('block-writes-url-interrupt', () => runCapture(['--url', '/a/b', ...ARM], [async () => {}, async (p, ms, { interrupt }) => { p.pageSends('w1', 'POST', URL_('/stock/update'), { extra: WRITE }); await p.wait(20); await interrupt(); }], { page: miniChrome(tab) }));
    await record('block-writes-interrupt-no-url', () => runCapture(ARM, [async () => {}, async (p, ms, { interrupt }) => { p.pageSends('w1', 'POST', URL_('/stock/update'), { extra: WRITE }); await p.wait(20); await interrupt(); }], { page: miniChrome(tab) }));
    // the page cannot be left (Page.navigate is never answered): what a run without --script does is what it always did — the interception is ended, then the tab is closed — at the end and on Ctrl-C
    await record('block-writes-url-leave-fails', () => runCapture(['--url', '/a/b', ...ARM], [async () => {}, async (p) => { p.pageSends('w1', 'POST', URL_('/stock/update'), { extra: WRITE }); await p.wait(30); }], { page: miniChrome({ ...tab, hang: ['Page.navigate'] }), leaveMs: 300 }));
    await record('block-writes-url-interrupt-leave-fails', () => runCapture(['--url', '/a/b', ...ARM], [async () => {}, async (p, ms, { interrupt }) => { p.pageSends('w1', 'POST', URL_('/stock/update'), { extra: WRITE }); await p.wait(20); await interrupt(); }], { page: miniChrome({ ...tab, hang: ['Page.navigate'] }), leaveMs: 300 }));
    await record('plain-url-interrupt', () => runCapture(['--url', '/a/b', '--seconds', '4'], [async (p, ms, { interrupt }) => { await interrupt(); }], { page: miniChrome(tab) }));
    await record('url-login-landing', async () => {
        const page = miniChrome(tab);
        page.transport.openFresh = async (url, { beforeNavigate } = {}) => { if (beforeNavigate) await beforeNavigate(page.conn); return { page: URL_('/login'), onLoginPage: true, sdk: {} }; };
        return runCapture(['--url', '/a/b', ...ARM], [async () => {}, async () => {}], { page });
    });
    await record('with-values', () => runCapture(['--seconds', '2', '--with-values'], [async (p) => { p.pageSends('w1', 'POST', URL_('/x/save'), { noPause: true, extra: { postData: '{"a":1}' } }); await p.wait(10); }]));
    await record('block-writes-with-block', () => runCapture([...ARM, '--block', 'modifySku'], [async () => {}, async (p) => { p.pageSends('w1', 'POST', URL_('/a/modifySku'), { extra: WRITE }); await p.wait(20); }]));
    await record('block-writes-lost-connection', () => runCapture(ARM, [async () => {}, async (p) => { p.closeWs(); await p.wait(10); }]));
    // the usage errors, one by one: nothing of the browser is touched
    const usage = async (argv) => {
        const err = [];
        const code = await main(['capture', '--site', 'fxg', ...argv], { stdout: { write() {} }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: () => fakePage().transport, lockDir: LOCK_DIR });
        return { code, err: err.join(''), sleeps: [], result: null, page: null };
    };
    for (const argv of [['--block-writes', '--seconds', '4'], ['--block-writes', '--out', '/tmp/x.json', '--reload'], ['--arm-after', '2', '--out', '/tmp/x.json'], ['--seconds', '99999999'], ['--block', ' ', '--out', '/tmp/x.json'], ['--with-values'], ['--bogus']]) {
        await record(`usage ${argv.join(' ')}`, () => usage(argv));
    }
    // the help
    const buf = [];
    const code = await main(['capture', '--help'], { stdout: { write: (s) => buf.push(s) }, stderr: { write() {} }, env: {} });
    out.push({ name: 'help', code, help: buf.join('') });
    return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    if (!process.argv[2] || process.argv[2].startsWith('-')) { process.stderr.write('node --import <tree>/test/hermetic.mjs tools/capture-differential.mjs <tree>\n'); process.exitCode = 2; } else {
        process.stdout.write(`${JSON.stringify(await run(process.argv[2]), null, 1)}\n`);
    }
}
