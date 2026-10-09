import { test } from 'node:test';
import assert from 'node:assert/strict';
import { URL_, runCapture } from './capture-helpers.mjs';

// A form post is a navigation (resource type Document), not a script request. Measured in Chrome 154: Fetch.failRequest on it replaces the
// tab by chrome-error://chromewebdata/ (the page and its state are gone); Fetch.fulfillRequest with 204 sends nothing and leaves the page as it is.
const ARGV = ['--block-writes', '--seconds', '4', '--arm-after', '1'];

test('a form post (Document) is answered 204 so the page stays where it is; a navigation by GET goes on', async () => {
    const r = await runCapture(ARGV, [
        async () => {},
        async (page) => {
            page.pageSends('nav1', 'POST', URL_('/a/save'), { type: 'Document', extra: { postData: 'k=v' } });
            page.pageSends('nav2', 'GET', URL_('/a/next'), { type: 'Document' });
            await page.wait(30);
        },
    ]);
    assert.deepEqual(r.page.calls('Fetch.fulfillRequest').map((c) => [c.params.requestId, c.params.responseCode]), [['fetch-nav1', 204]]);
    assert.equal(r.page.calls('Fetch.failRequest').length, 0, 'failing a navigation would replace the page by an error page');
    assert.deepEqual(r.page.calls('Fetch.continueRequest').map((c) => c.params.requestId), ['fetch-nav2']);
    assert.deepEqual(r.page.chrome.leftBrowser, []);
    assert.equal(r.result.blockedRaw[0].type, 'Document');
    assert.equal(r.result.blockedRaw[0].postData, 'k=v');
    assert.equal(r.result.blockWrites.interceptedWrites, 1);
    assert.match(r.err, /\[BLOCKED\] POST .*\/a\/save — recorded and answered 204 \(the page stays\), nothing sent/);
    assert.equal(r.code, 0, r.err);
});

test('a script write is still failed, not answered 204; a redirected form post is stopped at its first hop', async () => {
    const r = await runCapture(ARGV, [
        async () => {},
        async (page) => {
            page.pageSends('x1', 'POST', URL_('/a/save'), { extra: { postData: '{}' } });
            page.pageSends('f1', 'POST', URL_('/form/r307'), { type: 'Document', extra: { postData: 'k=v' } });
            await page.wait(30);
        },
    ]);
    assert.deepEqual(r.page.calls('Fetch.failRequest').map((c) => c.params.requestId), ['fetch-x1']);
    assert.deepEqual(r.page.calls('Fetch.fulfillRequest').map((c) => c.params.requestId), ['fetch-f1']);
    assert.deepEqual(r.result.blockedRaw.map((b) => b.type), ['XHR', 'Document']);
});

test('a Document request that matches a --block text is answered 204 too (the page keeps its state)', async () => {
    const r = await runCapture(['--block', 'modifySku', '--seconds', '3'], [async (page) => {
        // (--block alone pauses by URL text, any type)
        page.pageSends('n1', 'GET', URL_('/a/modifySku'), { type: 'Document' });
        await page.wait(30);
    }]);
    assert.deepEqual(r.page.calls('Fetch.fulfillRequest').map((c) => c.params.requestId), ['fetch-n1']);
    assert.equal(r.page.calls('Fetch.failRequest').length, 0);
});

// A CSP violation report is a POST the browser itself sends. The network layer calls its type Other; the Fetch domain calls it CSPViolationReport
// (measured in Chrome 154: a pattern for Other does not pause it, a pattern for CSPViolationReport does, and failing it keeps it from the server).
test('a CSP violation report is paused and failed like any other write: it is not an escape, and it does not make the exit code 1', async () => {
    const r = await runCapture(ARGV, [async () => {}, async (page) => {
        page.pageSends('csp1', 'POST', URL_('/csp-report'), { type: 'Other', fetchType: 'CSPViolationReport', extra: { postData: '{"csp-report":{"blocked-uri":"x"}}' } });
        await page.wait(30);
    }]);
    assert.equal(r.result.blockedRaw[0].type, 'CSPViolationReport');
    assert.equal(r.result.blockedRaw[0].answered, true);
    assert.equal(r.result.blockWrites.interceptedWrites, 1);
    assert.deepEqual(r.result.blockWrites.escaped, []);
    assert.deepEqual(r.page.chrome.leftBrowser, []);
    assert.equal(r.code, 0, r.err);
    const enable = r.page.calls('Fetch.enable').find((c) => c.params.patterns.length > 0);
    assert.ok(enable.params.patterns.some((p) => p.resourceType === 'CSPViolationReport'), 'the armed patterns name it');
});
