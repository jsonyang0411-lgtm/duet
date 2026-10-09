// A fake tab for the page driver's tests: the CDP calls the driver makes, answered over the DOM stub (test/dom-stub.mjs), with a virtual
// clock. Runtime.evaluate really runs the driver's in-page source (PAGE_SOURCE) in a vm against the stub document; Input.* goes through the
// stub's mouse / keyboard model; dialogs, navigation and network events are raised by the tests through the handle this returns.
//
// Not a test file (no ".test." in the name). Nothing here reaches a browser or a network.

import { StubDocument, pageOver } from './dom-stub.mjs';
import { runSteps } from '../src/page-driver.mjs';

/** A virtual clock: `sleep` moves time forward (and runs what was scheduled for it); nothing waits for real. */
export function makeClock(start = 1_000_000) {
    let t = start;
    const scheduled = [];
    const run = () => {
        for (;;) {
            const due = scheduled.filter((s) => s.at <= t).sort((a, b) => a.at - b.at)[0];
            if (!due) return;
            scheduled.splice(scheduled.indexOf(due), 1);
            due.fn();
        }
    };
    return {
        now: () => t,
        sleep: async (ms) => { t += Math.max(0, ms); run(); },
        advance(ms) { t += ms; run(); },
        /** run `fn` when `ms` of virtual time have passed */
        after(ms, fn) { scheduled.push({ at: t + ms, fn }); },
    };
}

/** The page as the browser's DOM view (CDP DOM.getDocument with pierce) shows it, closed shadow roots and frame documents included. */
export function cdpTree(doc) {
    const node = (n, mode) => {
        if (n.nodeType === 3) return { nodeType: 3, nodeName: '#text', nodeValue: n.data };
        const out = { nodeType: n.nodeType, nodeName: n.nodeType === 9 ? '#document' : n.nodeType === 11 ? '#document-fragment' : n.tagName, children: n.childNodes.map((c) => node(c)) };
        if (n.nodeType === 11) out.shadowRootType = mode;
        if (n.nodeType === 1) {
            const roots = [];
            if (n.shadowRoot) roots.push(node(n.shadowRoot, 'open'));
            if (n.closedRoot) roots.push(node(n.closedRoot, 'closed'));
            if (roots.length) out.shadowRoots = roots;
            if (n.frameDoc) out.contentDocument = node(n.frameDoc);
        }
        return out;
    };
    return node(doc);
}

/**
 * @param {string} html    the page
 * @param {object} [o]
 * @param {object} [o.doc] StubDocument options (url, width, height)
 * @returns the handle: { doc, page, tab, clock, calls, emit, run, ... }
 */
export function fakeTab(html, o = {}) {
    const doc = new StubDocument(html, o.doc);
    const page = pageOver(doc);
    const clock = o.clock ?? makeClock();
    const handlers = new Map();
    const calls = [];
    const fake = {
        doc, page, clock, calls, handlers,
        dialog: null, // the open native dialog, if any
        csp: null, // a page's Content-Security-Policy as far as the probe is concerned: 'self' (connect-src 'self': a data: fetch is blocked), 'none' (nothing is let through)
        networkEnabled: true, // what the caller did to the tab's Network domain (capture enables it): with false no request is reported and the driver's probe gets no event
        hang: new Set(), // methods that never answer
        fail: new Map(), // method -> error to throw (once or always)
        sendCount(method) { return calls.filter((c) => c.method === method).length; },
        callsOf(method) { return calls.filter((c) => c.method === method).map((c) => c.params); },
        emit(event, params = {}) { for (const fn of [...(handlers.get(event) ?? [])]) fn(params); },
        listeners(event) { return (handlers.get(event) ?? new Set()).size; },
        /** a native dialog: the page is blocked until Page.handleJavaScriptDialog answers it */
        openDialog(type, message = 'ok') {
            fake.dialog = { type, message, waiters: [] };
            fake.emit('Page.javascriptDialogOpening', { type, message, url: doc.location.href, hasBrowserHandler: false });
        },
        navigate(href, { within = false } = {}) {
            doc.location = new URL(href, doc.location.href);
            doc.baseURI = doc.location.href;
            fake.emit(within ? 'Page.navigatedWithinDocument' : 'Page.frameNavigated', within ? { frameId: 'main', url: doc.location.href } : { frame: { id: 'main', url: doc.location.href } });
        },
        request(id, type = 'XHR') { if (fake.networkEnabled) fake.emit('Network.requestWillBeSent', { requestId: id, type, request: { method: 'GET', url: 'http://x/' } }); },
        response(id) { if (fake.networkEnabled) fake.emit('Network.responseReceived', { requestId: id, type: 'XHR', response: { status: 200 } }); },
        finish(id) { if (fake.networkEnabled) fake.emit('Network.loadingFinished', { requestId: id }); },
        failed(id) { if (fake.networkEnabled) fake.emit('Network.loadingFailed', { requestId: id }); },
        run(steps, extra = {}) {
            return runSteps({ tab: fake.tab, steps, now: clock.now, sleep: clock.sleep, ...extra });
        },
    };
    doc.onNavigate = (a) => { fake.navigate(a.href); };
    const blocked = () => (fake.dialog ? new Promise((resolve) => fake.dialog.waiters.push(resolve)) : null);
    fake.tab = {
        on(event, fn) {
            if (!handlers.has(event)) handlers.set(event, new Set());
            handlers.get(event).add(fn);
            return () => handlers.get(event)?.delete(fn);
        },
        async send(method, params = {}) {
            calls.push({ method, params: JSON.parse(JSON.stringify(params)) });
            if (fake.hang.has(method)) return new Promise(() => {});
            const failure = fake.fail.get(method);
            if (failure) { if (failure.once) fake.fail.delete(method); throw failure.error; }
            switch (method) {
            case 'Runtime.evaluate': {
                const wait = blocked();
                if (wait) await wait;
                // the driver's probe for a Network domain that is not on (F08): a same-origin fetch with cache "only-if-cached", then a fetch of a data: URL — the browser reports
                // them exactly when the domain is on, and a page's CSP (`fake.csp`: 'self' = data: is blocked, 'none' = both are) keeps it from reporting what it blocks
                const probe = /(dy-probe-[a-z0-9]+)/.exec(params.expression);
                if (probe) {
                    const sameOrigin = /only-if-cached/.test(params.expression);
                    const reported = fake.networkEnabled && fake.csp !== 'none' && (sameOrigin || fake.csp !== 'self');
                    if (reported) {
                        const url = sameOrigin ? `${doc.location.origin}/${probe[1]}` : `data:text/plain,${probe[1]}`;
                        fake.emit('Network.requestWillBeSent', { requestId: `probe-${probe[1]}-${sameOrigin ? 'o' : 'd'}`, type: 'Fetch', request: { method: 'GET', url } });
                        fake.emit('Network.loadingFailed', { requestId: `probe-${probe[1]}-${sameOrigin ? 'o' : 'd'}` });
                    }
                    return { result: { type: 'number', value: 1 } };
                }
                try {
                    const value = page.evaluate(params.expression);
                    return { result: { type: typeof value, value } };
                } catch (err) {
                    return { result: { type: 'object', subtype: 'error' }, exceptionDetails: { text: 'Uncaught', exception: { className: String(err?.name ?? 'Error'), description: String(err?.message ?? err) } } };
                }
            }
            case 'Input.dispatchMouseEvent': {
                if (params.type === 'mouseWheel') { doc.scrollBy(params.deltaY); return {}; }
                doc.mouse(params.type, params.x, params.y);
                const wait = blocked();
                if (wait) await wait;
                return {};
            }
            case 'Input.insertText': doc.insertText(params.text); return {};
            case 'Input.dispatchKeyEvent': {
                doc.pressKey(params.key, params.type);
                return {};
            }
            case 'Page.handleJavaScriptDialog': {
                const d = fake.dialog;
                if (!d) throw new Error('No dialog is showing');
                fake.dialog = null;
                d.accepted = Boolean(params.accept);
                fake.lastDialogAnswer = { accept: Boolean(params.accept), type: d.type };
                d.waiters.forEach((w) => w());
                return {};
            }
            case 'Network.enable': fake.networkEnabled = true; return {};
            case 'Network.disable': fake.networkEnabled = false; return {};
            case 'Page.getFrameTree': return { frameTree: { frame: { id: 'main', url: doc.location.href } } };
            case 'DOM.getDocument': return { root: cdpTree(doc) };
            default: return {};
            }
        },
    };
    return fake;
}

/** Steps with defaults for a test: `steps(...)` of plain objects. */
export const script = (...steps) => steps;
