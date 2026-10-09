import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PageTransport } from '../src/transport.mjs';
import { getSite } from '../src/sites.mjs';
import { startFakeChrome } from './fake-chrome.mjs';
import { TAB, URL_, runCapture } from './capture-helpers.mjs';

// With two tabs of one site open, the first version attached to one of them (the most recently activated, as /json/list orders them) and
// said nothing: a write made in the other tab reached the platform, unreported (review, M2).
const ARGV = ['--block-writes', '--seconds', '4', '--arm-after', '1'];

test('the run says which page it is attached to (path only, no query) and how many other tabs of the site it does not cover', async () => {
    const r = await runCapture(ARGV, [async () => {}, async () => {}], { tab: { targetId: TAB, href: URL_('/a/b?secret=1&aavid=42'), siblings: 2 } });
    assert.match(r.err, /\[TAB\] attached to https:\/\/fxg\.jinritemai\.com\/a\/b \(target ABCDEF12\); 2 other tab\(s\) of this site are NOT covered — operate only this one/);
    assert.doesNotMatch(r.err, /secret=1|aavid/);
    assert.ok(r.err.indexOf('[TAB]') < r.err.indexOf('[ARMED]'), 'said before the window is armed');
});

test('with no other tab there is no warning; a plain capture (nothing intercepted) prints no [TAB] line', async () => {
    const alone = await runCapture(ARGV, [async () => {}, async () => {}], { tab: { targetId: TAB, href: URL_('/a/b'), siblings: 0 } });
    assert.match(alone.err, /\[TAB\] attached to https:\/\/fxg\.jinritemai\.com\/a\/b \(target ABCDEF12\)\n/);
    assert.doesNotMatch(alone.err, /NOT covered/);
    const plain = await runCapture(['--seconds', '2'], [async () => {}], { tab: { targetId: TAB, href: URL_('/a/b'), siblings: 3 } });
    assert.doesNotMatch(plain.err, /\[TAB\]/);
});

test('PageTransport.connect counts the other tabs of the site (same origin, login tabs included; other origins and about:blank not)', async () => {
    const chrome = await startFakeChrome({ pages: [
        { id: 'T1', url: 'https://fxg.jinritemai.com/a/one?x=1' },
        { id: 'T2', url: 'https://fxg.jinritemai.com/a/two' },
        { id: 'T3', url: 'https://fxg.jinritemai.com/login' },
        { id: 'T4', url: 'https://compass.jinritemai.com/shop' },
        { id: 'T5', url: 'about:blank' },
    ] });
    try {
        const t = new PageTransport({ site: getSite('fxg'), endpoint: chrome.endpoint, note() {} });
        await t.connect();
        assert.equal(t.tab.targetId, 'T1', 'the first tab of the origin that is not a login page (the order /json/list gives)');
        assert.equal(t.siblings, 2);
        assert.equal(t.state.href, 'https://fxg.jinritemai.com/a/one?x=1');
        t.close();
    } finally { await chrome.close(); }
});

test('merge follow-up: a tab of the site that another DevTools client holds (Chrome lists it without a webSocketDebuggerUrl; the transport never connects to it) is still an other tab this run does not cover — it is counted for [TAB]', async () => {
    const chrome = await startFakeChrome({ pages: [
        { id: 'T1', url: 'https://fxg.jinritemai.com/a/one' },
        { id: 'T2', url: 'https://fxg.jinritemai.com/a/two', attachedElsewhere: true },
        { id: 'T3', url: 'https://compass.jinritemai.com/shop', attachedElsewhere: true },
        { id: 'T4', url: 'https://fxg.jinritemai.com/a/three' },
    ] });
    try {
        const t = new PageTransport({ site: getSite('fxg'), endpoint: chrome.endpoint, note() {} });
        await t.connect();
        assert.equal(t.tab.targetId, 'T1');
        assert.equal(t.siblings, 2, 'T4, and T2 that is held by someone else (not T3: another site)');
        t.close();
        // the tab that is held elsewhere is never the one used, whatever the order
        const first = await startFakeChrome({ pages: [{ id: 'H1', url: 'https://fxg.jinritemai.com/a/held', attachedElsewhere: true }, { id: 'T1', url: 'https://fxg.jinritemai.com/a/one' }] });
        try {
            const t2 = new PageTransport({ site: getSite('fxg'), endpoint: first.endpoint, note() {} });
            await t2.connect();
            assert.equal(t2.tab.targetId, 'T1');
            assert.equal(t2.siblings, 1);
            t2.close();
        } finally { await first.close(); }
    } finally { await chrome.close(); }
});
