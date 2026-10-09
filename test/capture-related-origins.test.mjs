import { test } from 'node:test';
import assert from 'node:assert/strict';
import { help, relatedTo, siteOf, uncoveredTargets } from '../src/commands/capture.mjs';
import { TAB, URL_, runCapture } from './capture-helpers.mjs';

// R1 of the second review. The first fix of F1 (a worker that lives only inside the window) kept every worker discovery reported, but named it only when its origin was the site's, the origin
// of a frame that is a target of its own, or could not be told. Measured in Chrome 154 (tools/capture-e2e.mjs: shared-worker-same-site-transient / -lingering / -at-arming,
// shared-worker-xsite-in-same-site, shared-worker-after-navigation-xsite / -same-site): a SharedWorker of a frame of the same SITE and another ORIGIN (a frame in the page's process: it is no
// target, so no event says its origin), of a frame of another site nested in such a frame (a target whose parent frame is no target), or of the page the tab navigated to wrote to the server while the
// run said complete: true with nothing listed. A worker is held to belong to this tab when it is of the same site as an origin the tab is known to use.
const ARGV = ['--block-writes', '--seconds', '4', '--arm-after', '1'];
const ORIGIN = 'https://fxg.jinritemai.com';
const PAGE_ONLY = { targetInfos: [{ targetId: TAB, type: 'page', url: URL_('/a/b') }], tab: { targetId: TAB, href: URL_('/a/b') } };
const workerInfo = (targetId, type, url) => ({ targetId, type, url, attached: false });
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const comesAndGoes = async (page, info, { lives = 30, gone = true } = {}) => {
    page.emitEvent('Target.targetCreated', { targetInfo: info });
    await page.wait(lives);
    if (gone) page.emitEvent('Target.targetDestroyed', { targetId: info.targetId });
    await page.wait(20);
};
const navigatesTo = (page, url) => page.emitEvent('Target.targetInfoChanged', { targetInfo: { targetId: TAB, type: 'page', url, attached: true } });
const kinds = (r) => r.result.blockWrites.uncovered.map((u) => `${u.kind}|${u.url}`);

// ---- the site of an origin
test('siteOf: the host without scheme and port — an IP address or a name of one label as it is, otherwise the last two labels (never fewer than the registrable domain has, so a match is never missed)', () => {
    assert.equal(siteOf('https://fxg.jinritemai.com'), 'jinritemai.com');
    assert.equal(siteOf('http://compass.jinritemai.com:8443'), 'jinritemai.com');
    assert.equal(siteOf('https://jinritemai.com'), 'jinritemai.com');
    assert.equal(siteOf('https://a.b.c.example.org/x?y#z'), 'example.org');
    assert.equal(siteOf('HTTPS://FXG.JinRiTeMai.COM'), 'jinritemai.com', 'case does not matter');
    assert.equal(siteOf('https://fxg.jinritemai.com.'), 'jinritemai.com', 'a trailing dot is the same name');
    assert.equal(siteOf('http://127.0.0.1:8080'), '127.0.0.1');
    assert.equal(siteOf('http://127.0.0.2:8080'), '127.0.0.2', 'two addresses of one network are two sites');
    assert.equal(siteOf('http://[::1]:8080'), '[::1]');
    assert.equal(siteOf('http://localhost:3000'), 'localhost');
    assert.equal(siteOf('http://intranet'), 'intranet');
    assert.equal(siteOf('https://a.co.uk'), 'co.uk', 'over-matches (the public suffix list is not carried), never under-matches');
    assert.equal(siteOf('null'), null);
    assert.equal(siteOf('file:///tmp/x'), null, 'an address with no host is no site');
    assert.equal(siteOf('about:blank'), null);
    assert.equal(siteOf('not a url'), null);
    assert.equal(siteOf(undefined), null);
    assert.equal(siteOf(''), null);
    assert.equal(siteOf('chrome-extension://abcdefghijklmnopabcdefghijklmnop'), 'abcdefghijklmnopabcdefghijklmnop');
});

test('relatedTo: the same site as any of the origins — another subdomain, another port, another scheme — and nothing else', () => {
    assert.equal(relatedTo('https://x.jinritemai.com', ['https://fxg.jinritemai.com']), true);
    assert.equal(relatedTo('http://127.0.0.1:2', ['http://127.0.0.1:1']), true);
    assert.equal(relatedTo('http://fxg.jinritemai.com', ['https://fxg.jinritemai.com']), true, 'another scheme');
    assert.equal(relatedTo('http://localhost:1', ['http://127.0.0.1:1']), false, 'localhost is not 127.0.0.1');
    assert.equal(relatedTo('http://[::1]:1', ['http://127.0.0.1:1', 'http://localhost:1']), false);
    assert.equal(relatedTo('https://unrelated.example.org', ['https://fxg.jinritemai.com']), false);
    assert.equal(relatedTo('https://unrelated.example.org', ['https://fxg.jinritemai.com', 'https://unrelated.example.org']), true, 'any of them');
    assert.equal(relatedTo('null', ['https://fxg.jinritemai.com']), false);
    assert.equal(relatedTo('null', ['null']), false, 'two things that are no address are not one site');
    assert.equal(relatedTo('not a url', ['null', 'also not a url']), false);
    assert.equal(relatedTo('https://x.jinritemai.com', []), false);
    assert.equal(relatedTo('https://x.jinritemai.com', ['null']), false, 'an origin that is no address is nobody\'s site');
});

test('uncoveredTargets with `related`: a shared or service worker of the same site as an origin the tab uses is named, with its own kind — after the exact rules (the site, a frame of this tab); workers of other sites, and pages, are not', () => {
    const infos = [
        { targetId: 'W1', type: 'shared_worker', url: 'https://other.jinritemai.com/shared.js?token=zz' },
        { targetId: 'W2', type: 'service_worker', url: 'https://other.jinritemai.com/service.js' },
        { targetId: 'W3', type: 'shared_worker', url: 'https://compass.jinritemai.com/shared.js' },
        { targetId: 'W4', type: 'shared_worker', url: 'https://unrelated.example.org/shared.js' },
        { targetId: 'W5', type: 'shared_worker', url: `${ORIGIN}/shared.js` },
        { targetId: 'W6', type: 'shared_worker', url: 'https://frame.example.net/shared.js' },
        { targetId: 'P1', type: 'page', url: 'https://other.jinritemai.com/some/tab' },
        { targetId: 'W7', type: 'worker', url: 'https://other.jinritemai.com/dedicated.js' },
    ];
    // (the site's own origin is always one of the origins the site rule goes by: a sibling host of the platform is named without anything else being known)
    const none = uncoveredTargets(infos, { tabId: TAB, origin: ORIGIN });
    assert.deepEqual(none.map((u) => u.targetId), ['W1', 'W2', 'W3', 'W5'], 'without frames or pages the tab went to, the workers of the site\'s own site are named — not those of other sites (W4, W6)');
    const list = uncoveredTargets(infos, { tabId: TAB, origin: ORIGIN, frameOrigins: ['https://frame.example.net'], related: ['https://compass.jinritemai.com'] });
    assert.deepEqual(list.map((u) => `${u.targetId}|${u.kind}|${u.url}`).sort(), [
        'W1|shared worker of a related origin|https://other.jinritemai.com/shared.js',
        'W2|service worker of a related origin|https://other.jinritemai.com/service.js',
        'W3|shared worker of a related origin|https://compass.jinritemai.com/shared.js',
        'W5|shared worker of the site|https://fxg.jinritemai.com/shared.js',
        'W6|shared worker of a frame of this tab|https://frame.example.net/shared.js',
    ].sort());
    assert.ok(list.filter((u) => u.kind.includes('related')).every((u) => /same site as the page, one of its frames or a page this tab went to/.test(u.reason) && /no target/.test(u.reason)), 'the reason says why a worker of another origin is named');
    assert.ok(list.filter((u) => !u.kind.includes('related')).every((u) => !/same site as the page/.test(u.reason)), 'and says nothing of it for a worker of the site\'s own origin or of a frame\'s');
    const exact = uncoveredTargets([{ targetId: 'S11', type: 'service_worker', url: `${ORIGIN}/service.js` }, { targetId: 'S12', type: 'service_worker', url: 'https://frame.example.net/service.js' }], { tabId: TAB, origin: ORIGIN, frameOrigins: ['https://frame.example.net'] });
    assert.deepEqual(exact.map((u) => u.kind), ['service worker of the site', 'service worker of a frame of this tab']);
    assert.ok(exact.every((u) => !/same site as the page/.test(u.reason)), 'a service worker of an exact origin is not described as a related one');
    assert.equal(JSON.stringify(list).includes('token=zz'), false, 'no query string');
    // a sibling host of the site of a frame of this tab is related to the frame (its origin alone is known: the frame is a target, an in-process frame of its site is not)
    const sibling = uncoveredTargets([{ targetId: 'W10', type: 'shared_worker', url: 'https://x.frame.example.net/shared.js' }], { tabId: TAB, origin: ORIGIN, frameOrigins: ['https://frame.example.net'] });
    assert.deepEqual(sibling.map((u) => u.kind), ['shared worker of a related origin']);
    // a related origin that is only a page the tab went to (another site) names the workers of that origin
    const away = uncoveredTargets([{ targetId: 'W8', type: 'shared_worker', url: 'http://localhost:8080/shared.js' }], { tabId: TAB, origin: ORIGIN, related: ['http://localhost:8080'] });
    assert.deepEqual(away.map((u) => u.kind), ['shared worker of a related origin']);
    // a worker the run holds a session for is covered, as before; a service worker never is
    assert.deepEqual(uncoveredTargets([{ targetId: 'W9', type: 'shared_worker', url: 'https://other.jinritemai.com/s.js' }], { tabId: TAB, origin: ORIGIN, covered: new Set(['W9']) }), []);
});

// ---- in a run
test('R1: a shared worker of a frame of the same SITE and another ORIGIN (in the page\'s process: no target, no event says its origin) that comes and goes while armed is named — origin only, when it started and ended', async () => {
    const r = await runCapture(ARGV, [async () => {}, (page) => comesAndGoes(page, workerInfo('SW1', 'shared_worker', 'https://other.jinritemai.com/shared.js?token=zz#frag'))], PAGE_ONLY);
    const u = r.result.blockWrites.uncovered;
    assert.deepEqual(u.map((x) => `${x.kind}|${x.url}|${x.targetId}`), ['shared worker of a related origin (already gone)|https://other.jinritemai.com|SW1']);
    assert.match(u[0].createdAt, ISO);
    assert.match(u[0].destroyedAt, ISO);
    assert.ok(u[0].createdAt <= u[0].destroyedAt);
    assert.match(u[0].reason, /started while armed and ended again before the window did — its origin is not the page's but the same site as the page/);
    assert.equal(r.result.blockWrites.complete, false);
    assert.deepEqual(r.result.blockWrites.notCovered, ['shared worker of a related origin (already gone)']);
    assert.match(r.err, /\[UNCOVERED\] \(found by the end of the window\) 1 item\(s\).*shared worker of a related origin \(already gone\) https:\/\/other\.jinritemai\.com \(target SW1\)/);
    assert.match(r.err, /\[NOT_COMPLETE\] the interception did NOT cover: shared worker of a related origin \(already gone\)/);
    assert.doesNotMatch(r.err + JSON.stringify(r.result), /token=zz|shared\.js|#frag/, 'nothing of the script\'s path or query is kept');
    assert.equal(r.code, 0);
});

test('R1: the same worker still alive when the window ends is named once, by the target list (and says when it started); one that exists at arming is named before the go-ahead', async () => {
    const infos = [...PAGE_ONLY.targetInfos];
    const alive = await runCapture(ARGV, [async () => {}, async (page) => { const w = workerInfo('SW2', 'shared_worker', 'https://other.jinritemai.com/shared.js'); infos.push(w); await comesAndGoes(page, w, { gone: false }); }], { ...PAGE_ONLY, targetInfos: () => infos });
    assert.deepEqual(kinds(alive), ['shared worker of a related origin|https://other.jinritemai.com/shared.js']);
    assert.match(alive.result.blockWrites.uncovered[0].createdAt, ISO);
    assert.equal(alive.result.blockWrites.uncovered[0].destroyedAt, null);
    assert.equal(alive.result.blockWrites.complete, false);
    const atArming = await runCapture(ARGV, [async () => {}, async () => {}], { ...PAGE_ONLY, targetInfos: [...PAGE_ONLY.targetInfos, workerInfo('SW3', 'shared_worker', 'https://other.jinritemai.com/shared.js')] });
    assert.deepEqual(kinds(atArming), ['shared worker of a related origin|https://other.jinritemai.com/shared.js']);
    const lines = atArming.err.split('\n');
    assert.ok(lines.findIndex((l) => /^\[UNCOVERED\].*shared worker of a related origin/.test(l)) < lines.findIndex((l) => l.startsWith('[ARMED]')), 'named before [ARMED]');
    assert.match(lines.find((l) => l.startsWith('[ARMED]')), /only if you accept that what the \[UNCOVERED\] items above send reaches the platform$/);
});

test('R1: the site\'s own origin is where the run begins even when nothing says where the tab is (a stand-in with no address): a sibling host of the site is related', async () => {
    const r = await runCapture(ARGV, [async () => {}, (page) => comesAndGoes(page, workerInfo('SW11', 'shared_worker', 'https://other.jinritemai.com/shared.js'))]);
    assert.deepEqual(kinds(r), ['shared worker of a related origin (already gone)|https://other.jinritemai.com']);
});

test('R1: a service worker or a dedicated worker the run did not attach to, of the same site, is named too — each with its own kind', async () => {
    const r = await runCapture(ARGV, [async () => {}, async (page) => {
        await comesAndGoes(page, workerInfo('SV1', 'service_worker', 'https://other.jinritemai.com/service.js'));
        await comesAndGoes(page, workerInfo('WK1', 'worker', 'https://other.jinritemai.com/worker.js'));
    }], PAGE_ONLY);
    assert.deepEqual(kinds(r).sort(), [
        'dedicated worker of a related origin (not attached, already gone)|https://other.jinritemai.com',
        'service worker of a related origin (already gone)|https://other.jinritemai.com',
    ]);
});

test('R1: a worker of another SITE is still not this run\'s business (discovery is browser-wide: other tabs, other sites) — nothing is named and the run is complete', async () => {
    const r = await runCapture(ARGV, [async () => {}, async (page) => {
        await comesAndGoes(page, workerInfo('O1', 'shared_worker', 'https://unrelated.example.org/shared.js'));
        await comesAndGoes(page, workerInfo('O2', 'service_worker', 'https://unrelated.example.org/service.js'));
        await comesAndGoes(page, workerInfo('O3', 'worker', 'http://localhost:8080/worker.js'));
        await comesAndGoes(page, workerInfo('O4', 'shared_worker', 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/shared.js'));
    }], PAGE_ONLY);
    assert.deepEqual(r.result.blockWrites.uncovered, []);
    assert.equal(r.result.blockWrites.complete, true);
    assert.doesNotMatch(r.err, /UNCOVERED|NOT_COMPLETE/);
});

test('R1: the tab navigated to another site while armed: the SharedWorker its new page starts (an origin that is not the one the run began with, nor the same site) is named; so is one of an origin the tab has left again', async () => {
    const away = await runCapture(ARGV, [async () => {}, async (page) => {
        navigatesTo(page, 'https://unrelated.example.org/page?x=1');
        await page.wait(10);
        await comesAndGoes(page, workerInfo('SW4', 'shared_worker', 'https://unrelated.example.org/shared.js'));
    }], PAGE_ONLY);
    assert.deepEqual(kinds(away), ['shared worker of a related origin (already gone)|https://unrelated.example.org']);
    assert.equal(away.result.blockWrites.complete, false);
    assert.doesNotMatch(away.err + JSON.stringify(away.result), /x=1/);
    // …and back: the history of the tab's origins stays (a worker the page of the other origin started can outlive the page)
    const infos = [...PAGE_ONLY.targetInfos];
    const back = await runCapture(ARGV, [async () => {}, async (page) => {
        navigatesTo(page, 'https://unrelated.example.org/page');
        await page.wait(10);
        navigatesTo(page, URL_('/a/b'));
        await page.wait(10);
        const w = workerInfo('SW5', 'shared_worker', 'https://unrelated.example.org/shared.js');
        infos.push(w);
        await comesAndGoes(page, w, { gone: false });
    }], { ...PAGE_ONLY, targetInfos: () => infos });
    assert.deepEqual(kinds(back), ['shared worker of a related origin|https://unrelated.example.org/shared.js']);
});

test('R1: where the tab is when the run attaches counts too (a tab on the site\'s sign-on page, a stand-in that says its own origin); a page that is not a web page (about:blank) counts for nothing; the address of ANOTHER target does not make its origin the tab\'s', async () => {
    const onSso = await runCapture(ARGV, [async () => {}, (page) => comesAndGoes(page, workerInfo('SW6', 'shared_worker', 'https://sso.example.org/shared.js'))],
        { targetInfos: [{ targetId: TAB, type: 'page', url: 'https://sso.example.org/login' }], tab: { targetId: TAB, href: 'https://sso.example.org/login', origin: ORIGIN } });
    assert.deepEqual(kinds(onSso), ['shared worker of a related origin (already gone)|https://sso.example.org']);
    const blank = await runCapture(ARGV, [async () => {}, async (page) => {
        navigatesTo(page, 'about:blank');
        navigatesTo(page, 'chrome-error://chromewebdata/');
        await page.wait(10);
        await comesAndGoes(page, workerInfo('SW7', 'shared_worker', 'https://unrelated.example.org/shared.js'));
    }], PAGE_ONLY);
    assert.deepEqual(blank.result.blockWrites.uncovered, [], 'about:blank and an error page are no origin');
    const other = await runCapture(ARGV, [async () => {}, async (page) => {
        page.emitEvent('Target.targetCreated', { targetInfo: { targetId: 'OTHER', type: 'page', url: 'https://unrelated.example.org/other-tab', attached: false } });
        page.emitEvent('Target.targetInfoChanged', { targetInfo: { targetId: 'OTHER', type: 'page', url: 'https://unrelated.example.org/other-tab/2', attached: false } });
        await page.wait(10);
        await comesAndGoes(page, workerInfo('SW8', 'shared_worker', 'https://unrelated.example.org/shared.js'));
    }], PAGE_ONLY);
    assert.deepEqual(other.result.blockWrites.uncovered.map((u) => u.kind), ['new window while armed (opener not known)'], 'the other tab is named as a window, its worker is not the tab\'s');
});

test('R1: a frame of another site nested in a frame that is no target (a frame of the page\'s own site) has a parent frame that is neither the tab nor a target — the run attached to it, so it is this tab\'s and its origin is known (either order of the events)', async () => {
    const frame = (url, extra = {}) => ({ targetId: 'F9', type: 'iframe', url, parentFrameId: 'IN-PROCESS-FRAME', attached: true, ...extra });
    // discovery tells the address after the run attached (the frame waited for the debugger: its address was empty then)
    const afterAttach = await runCapture(ARGV, [async () => {}, async (page) => {
        const child = page.attachChild({ sessionId: 'S1', targetId: 'F9', kind: 'iframe', url: 'https://nested.example.org/frame', waiting: true });
        page.emitEvent('Target.targetCreated', { targetInfo: frame('') });
        page.emitEvent('Target.targetInfoChanged', { targetInfo: frame('https://nested.example.org/frame?x=1') });
        await child.ready();
        await comesAndGoes(page, workerInfo('X1', 'shared_worker', 'https://nested.example.org/shared.js'));
    }], PAGE_ONLY);
    assert.ok(kinds(afterAttach).includes('shared worker of a frame of this tab (already gone)|https://nested.example.org'), JSON.stringify(kinds(afterAttach)));
    assert.equal(afterAttach.result.blockWrites.complete, false);
    // discovery told the address BEFORE the attachment event: it is remembered until the frame is known to be this tab's
    const beforeAttach = await runCapture(ARGV, [async () => {}, async (page) => {
        page.emitEvent('Target.targetCreated', { targetInfo: frame('https://nested.example.org/frame') });
        await page.wait(10);
        const child = page.attachChild({ sessionId: 'S2', targetId: 'F9', kind: 'iframe', url: 'https://nested.example.org/frame', waiting: true });
        await child.ready();
        await comesAndGoes(page, workerInfo('X2', 'shared_worker', 'https://nested.example.org/shared.js'));
    }], PAGE_ONLY);
    assert.ok(kinds(beforeAttach).includes('shared worker of a frame of this tab (already gone)|https://nested.example.org'), JSON.stringify(kinds(beforeAttach)));
    // a frame the run did NOT attach to, whose parent is unknown, is not this tab's (a frame of another tab)
    const stranger = await runCapture(ARGV, [async () => {}, async (page) => {
        page.emitEvent('Target.targetCreated', { targetInfo: frame('https://nested.example.org/frame', { targetId: 'F8', attached: false }) });
        await page.wait(10);
        await comesAndGoes(page, workerInfo('X3', 'shared_worker', 'https://nested.example.org/shared.js'));
    }], PAGE_ONLY);
    assert.deepEqual(stranger.result.blockWrites.uncovered, []);
});

test('R1: a worker of a sibling host of the site of a frame the run attached to is named as one of a related origin (an in-process frame of that site has no target); the address discovery gave a frame is not lost to a later event that has none', async () => {
    const r = await runCapture(ARGV, [async () => {}, async (page) => {
        // discovery tells the address, then an event without one (a frame that waits for the debugger reports none); the run attaches afterwards
        page.emitEvent('Target.targetCreated', { targetInfo: { targetId: 'F7', type: 'iframe', url: 'https://nested.example.org/frame', parentFrameId: 'IN-PROCESS-FRAME', attached: true } });
        page.emitEvent('Target.targetInfoChanged', { targetInfo: { targetId: 'F7', type: 'iframe', url: '', parentFrameId: 'IN-PROCESS-FRAME', attached: true } });
        await page.wait(10);
        const child = page.attachChild({ sessionId: 'S7', targetId: 'F7', kind: 'iframe', url: 'https://nested.example.org/frame', waiting: true });
        await child.ready();
        await comesAndGoes(page, workerInfo('X7', 'shared_worker', 'https://sibling.nested.example.org/shared.js'));
    }], PAGE_ONLY);
    assert.deepEqual(kinds(r), ['shared worker of a related origin (already gone)|https://sibling.nested.example.org']);
});

test('R1: only a FRAME the run attached to makes its origin a frame\'s — a service worker or a dedicated worker it attached to does not (their origins are nobody\'s business unless they are the site\'s)', async () => {
    const r = await runCapture(ARGV, [async () => {}, async (page) => {
        const sw = page.attachChild({ sessionId: 'S5', targetId: 'SV5', kind: 'service_worker', url: 'https://unrelated.example.org/sw.js', waiting: false });
        await sw.ready();
        const wk = page.attachChild({ sessionId: 'S6', targetId: 'WK6', kind: 'worker', url: 'https://other-unrelated.example.net/w.js', waiting: false });
        await wk.ready();
        await comesAndGoes(page, workerInfo('Y5', 'shared_worker', 'https://unrelated.example.org/shared.js'));
        await comesAndGoes(page, workerInfo('Y6', 'shared_worker', 'https://other-unrelated.example.net/shared.js'));
    }], PAGE_ONLY);
    assert.deepEqual(r.result.blockWrites.uncovered.filter((u) => /^shared worker/.test(u.kind)), []);
});

test('R1: a frame whose address has no origin (a data: frame: the origin is "null") does not make every worker of no origin "of a frame of this tab" — the target list does not name a worker whose origin cannot be told', async () => {
    const infos = [...PAGE_ONLY.targetInfos, workerInfo('X8', 'shared_worker', 'data:text/javascript,onconnect=function(){}')];
    const r = await runCapture(ARGV, [async (page) => { page.attachChild({ sessionId: 'S8', targetId: 'F8', kind: 'iframe', url: 'data:text/html,hello', waiting: false }); await page.wait(30); }, async () => {}], { ...PAGE_ONLY, targetInfos: infos });
    assert.deepEqual(r.result.blockWrites.uncovered.filter((u) => /worker/.test(u.kind)), []);
});

test('R1: a frame nested two deep in frames of this tab — the first attached, the second a child of the first by its parent frame id — is this tab\'s as before', async () => {
    const r = await runCapture(ARGV, [async () => {}, async (page) => {
        page.emitEvent('Target.targetCreated', { targetInfo: { targetId: 'FA', type: 'iframe', url: 'https://ours.example.org/a', parentFrameId: TAB, attached: false } });
        page.emitEvent('Target.targetCreated', { targetInfo: { targetId: 'FB', type: 'iframe', url: 'https://nested.example.net/b', parentFrameId: 'FA', attached: false } });
        await comesAndGoes(page, workerInfo('XB', 'shared_worker', 'https://nested.example.net/shared.js'));
    }], PAGE_ONLY);
    assert.deepEqual(kinds(r), ['shared worker of a frame of this tab (already gone)|https://nested.example.net']);
});

test('R1: the target list at arming and at the end names a shared worker of a frame that was attached (nested under a frame that is no target) — the frame\'s own origin comes from the session the run holds', async () => {
    const infos = [...PAGE_ONLY.targetInfos,
        { targetId: 'F9', type: 'iframe', url: 'https://nested.example.org/frame', parentFrameId: 'IN-PROCESS-FRAME', attached: true },
        workerInfo('X4', 'shared_worker', 'https://nested.example.org/shared.js')];
    const r = await runCapture(ARGV, [async (page) => { page.attachChild({ sessionId: 'S3', targetId: 'F9', kind: 'iframe', url: 'https://nested.example.org/frame', waiting: false }); await page.wait(30); }, async () => {}], { ...PAGE_ONLY, targetInfos: infos });
    assert.deepEqual(kinds(r), ['shared worker of a frame of this tab|https://nested.example.org/shared.js']);
});

test('R1: with discovery off, the target list is where a nested frame the run attached to gets its address (the frame waited for the debugger: its address was empty then) — a shared worker of that origin is named', async () => {
    const infos = [...PAGE_ONLY.targetInfos,
        { targetId: 'F9', type: 'iframe', url: 'https://nested.example.org/frame', parentFrameId: 'IN-PROCESS-FRAME', attached: true },
        workerInfo('X9', 'shared_worker', 'https://nested.example.org/shared.js')];
    const r = await runCapture(ARGV, [async (page) => { const child = page.attachChild({ sessionId: 'S9', targetId: 'F9', kind: 'iframe', url: 'https://nested.example.org/frame', waiting: true }); await child.ready(); }, async () => {}],
        { ...PAGE_ONLY, targetInfos: infos, discoverError: 'not allowed' });
    assert.ok(kinds(r).includes('shared worker of a frame of this tab|https://nested.example.org/shared.js'), JSON.stringify(kinds(r)));
});

test('R1 in a run with discovery that failed: nothing is claimed about workers that came and went, and the origins the tab used are not needed for what the target list shows', async () => {
    const infos = [...PAGE_ONLY.targetInfos, workerInfo('SW9', 'shared_worker', 'https://other.jinritemai.com/shared.js')];
    const r = await runCapture(ARGV, [async () => {}, async () => {}], { ...PAGE_ONLY, targetInfos: infos, discoverError: 'not allowed' });
    assert.deepEqual(r.result.blockWrites.uncovered.map((u) => u.kind).sort(), ['could not check: windows this tab opened, and workers, that came and went again (Target.setDiscoverTargets)', 'shared worker of a related origin']);
});

test('R1: an iframe target whose parent frame is no target (nested in a frame of the page\'s own site) is this tab\'s when the run knows it — and is named when its interception does not work, as a direct child of the tab is', async () => {
    const nested = { targetId: 'F9', type: 'iframe', url: 'https://nested.example.org/frame?token=zz', parentFrameId: 'IN-PROCESS-FRAME' };
    assert.deepEqual(uncoveredTargets([nested], { tabId: TAB, origin: ORIGIN }), [], 'a frame whose parent is not known may be another tab\'s: not named');
    assert.deepEqual(uncoveredTargets([nested], { tabId: TAB, origin: ORIGIN, frameIds: new Set(['F9']) }).map((u) => `${u.kind}|${u.url}`), ['out-of-process iframe|https://nested.example.org/frame']);
    assert.deepEqual(uncoveredTargets([{ ...nested, targetId: 'F10', parentFrameId: 'F9' }], { tabId: TAB, origin: ORIGIN, frameIds: new Set(['F9']) }).map((u) => u.kind), ['out-of-process iframe'], 'a child of such a frame');
    assert.deepEqual(uncoveredTargets([nested], { tabId: TAB, origin: ORIGIN, frameIds: new Set(['F9']), covered: new Set(['F9']) }), [], 'one the run intercepts is covered');
    const infos = [...PAGE_ONLY.targetInfos, nested];
    const r = await runCapture(ARGV, [async (page) => { page.attachChild({ sessionId: 'S4', targetId: 'F9', kind: 'iframe', url: nested.url, waiting: false, enableFails: true }); await page.wait(30); }, async () => {}], { ...PAGE_ONLY, targetInfos: infos });
    assert.deepEqual(kinds(r), ['out-of-process iframe|https://nested.example.org/frame']);
    assert.equal(r.result.blockWrites.complete, false);
});

// ---- the words
test('R1: the help, the [ARMED] line and blockWrites.note say whose workers are named — the origins of this tab, of its frames and their sites — and the premise (site isolation)', async () => {
    const p = help.slice(help.indexOf('  --block-writes'), help.indexOf('  --arm-after')).replace(/\s+/g, ' ');
    for (const phrase of [
        'A worker is named when its origin is the tab\'s (now, or at any time since the run attached), one of its frames\', or of the same SITE (the host without port and scheme; its last two labels) as one of them',
        'a frame of the same site and another origin lives in the page\'s process and is no target of its own, so nothing says which origin it has',
        'the workers of other sites are not this tab\'s',
        'Chrome\'s site isolation, on by default, keeps a frame of another site out of the page\'s process; without it such a frame is not seen and its workers are not named',
    ]) assert.ok(p.includes(phrase), `the help says: ${phrase}`);
    const r = await runCapture(ARGV, [async () => {}, async () => {}], PAGE_ONLY);
    const note = r.result.blockWrites.note;
    assert.ok(note.includes('a worker is named when its origin is the tab\'s at any time since the run attached, a frame\'s, or of the same site as one of them'), note);
});
