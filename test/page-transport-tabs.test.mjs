import { test } from 'node:test';
import assert from 'node:assert/strict';
import { qianchuanContext } from '../src/qianchuan-account.mjs';
import { buildRequest } from '../src/request.mjs';
import { SITES } from '../src/sites.mjs';
import { PageTransport } from '../src/transport.mjs';
import { recordDirectRequests } from '../src/write-plan.mjs';
import { fakeDevtools } from './fake-devtools.mjs';

// Several tabs of the site open in the debugged Chrome (G4-02): the first tab the browser lists decides the advertiser account of a 千川 run, because the account is
// read from that tab's URL. The REAL page transport over a fake debugging endpoint (loopback, ephemeral port); every id here is made up.
const SITE = SITES.qianchuan;
const ACC_1 = '9300000000000001';
const ACC_2 = '9300000000000002';
const tabUrl = (aavid, path = 'home') => `${SITE.origin}/${path}${aavid === null ? '' : `?aavid=${aavid}`}`;
// what the page itself says for the context probe (the account of the tab that answers: here the first one's)
const contextOf = (aavid) => (expression) => (expression.includes('gfdatav1') ? { aavid, gfversion: '1.0.0.1' } : { sent: true, status: 200, responseURL: `${SITE.origin}/x`, contentType: 'application/json', text: '{"code":0,"data":{}}', headerNames: [], iframeXhrNative: null });

async function withTabs(urls, fn, { aavid = ACC_1 } = {}) {
    const cdp = await fakeDevtools({ home: urls[0], withTab: true, request: contextOf(aavid) });
    for (const url of urls.slice(1)) cdp.tabs.push({ id: `T${cdp.tabs.length + 1}`, type: 'page', url });
    const notes = [];
    const t = new PageTransport({ site: SITE, endpoint: cdp.endpoint, openIfMissing: false, note: (m) => notes.push(m) });
    try {
        return await fn({ t, notes, cdp });
    } finally {
        t.close();
        await cdp.close();
    }
}

test('two 千川 tabs on two advertiser accounts: the transport says so — in its description and once on stderr, as counts, never an account', async () => {
    await withTabs([tabUrl(ACC_1), tabUrl(ACC_2, 'uni-prom/list')], async ({ t, notes }) => {
        await t.request(buildRequest({ site: SITE, path: '/x' }));
        assert.deepEqual(t.tabInfo, { candidates: 2, accounts: 2 });
        assert.deepEqual(t.describe().tabs, { candidates: 2, accounts: 2 });
        assert.equal(notes.length, 1);
        assert.match(notes[0], /2 千川 tabs are open, on 2 different advertiser accounts/);
        assert.match(notes[0], /--aavid/);
        await t.request(buildRequest({ site: SITE, path: '/y' }));
        assert.equal(notes.length, 1, 'said once per transport');
        assert.doesNotMatch(`${notes.join('\n')}\n${JSON.stringify(t.describe())}`, new RegExp(`${ACC_1}|${ACC_2}`), 'no account id reaches the terminal or the result');
    });
});

test('two tabs on the SAME account (the home page and a Tools page), or one tab, or tabs of another site: no ambiguity is reported, and a single tab leaves the description as it was', async () => {
    await withTabs([tabUrl(ACC_1), tabUrl(ACC_1, 'tools/rules')], async ({ t, notes }) => {
        await t.request(buildRequest({ site: SITE, path: '/x' }));
        assert.deepEqual(t.describe().tabs, { candidates: 2, accounts: 1 });
        assert.deepEqual(notes, [], 'nothing to warn about');
    });
    await withTabs([tabUrl(ACC_1)], async ({ t, notes }) => {
        await t.request(buildRequest({ site: SITE, path: '/x' }));
        assert.equal(Object.hasOwn(t.describe(), 'tabs'), false);
        assert.deepEqual(notes, []);
    });
    // a tab with no aavid in its URL is no second account
    await withTabs([tabUrl(ACC_1), tabUrl(null, 'tools')], async ({ t, notes }) => {
        await t.request(buildRequest({ site: SITE, path: '/x' }));
        assert.deepEqual(t.describe().tabs, { candidates: 2, accounts: 1 });
        assert.deepEqual(notes, []);
    });
});

test('a WRITE on a 千川 page transport that sees two accounts is refused unless --aavid names one — nothing is sent; a read goes on (with the transport\'s note)', async () => {
    await withTabs([tabUrl(ACC_1), tabUrl(ACC_2, 'uni-prom/list')], async ({ t, notes, cdp }) => {
        // a read: the account of the first tab, as before, and the note is on stderr
        const read = await qianchuanContext(t, {});
        assert.equal(read.aavid, ACC_1);
        assert.equal(notes.length, 1);
        // the same transport as a write transport (makeWriteTransport marks it): refused, exit 2 (a usage error), before anything is asked of the platform
        recordDirectRequests(t, { execute: true, independent: true });
        const before = cdp.stats.evaluates;
        await assert.rejects(qianchuanContext(t, {}), (err) => err.exitCode === 2 && /2 千川 tabs are open on 2 different advertiser accounts/.test(err.message) && /--aavid/.test(err.hint));
        assert.equal(t.requests, 0, 'no request reached the platform');
        assert.ok(cdp.stats.evaluates >= before, 'only the read of the tab\'s own context was made');
        // --aavid names the account: it is the caller's word, and the write may go on as that account
        const pinned = await qianchuanContext(t, { aavid: ACC_2 });
        assert.equal(pinned.aavid, ACC_2);
    });
    // two tabs on the same account: a write goes on without --aavid
    await withTabs([tabUrl(ACC_1), tabUrl(ACC_1, 'tools')], async ({ t }) => {
        recordDirectRequests(t, { execute: true, independent: true });
        assert.equal((await qianchuanContext(t, {})).aavid, ACC_1);
    });
});

// ---- a request for another origin than the site's is not made from the site's page (G4-09) --------------------------------------------------------------

test('the page transport refuses a request whose URL is on another origin than the site\'s own (or one its pages call): nothing is handed to the page — a hand-built request is held to what --path is', async () => {
    await withTabs([tabUrl(ACC_1)], async ({ t, cdp }) => {
        const before = cdp.stats.evaluates;
        for (const url of ['https://other.example/collect', 'https://qianchuan.jinritemai.com.other.example/x', 'http://qianchuan.jinritemai.com/x', 'https://qianchuan.jinritemai.com:8443/x', 'https://fxg.jinritemai.com/x']) {
            await assert.rejects(t.request({ method: 'POST', url, headers: [], body: '{}', bodyType: 'json' }), (err) => err.exitCode === 2 && /is not an origin the qianchuan page calls; nothing was sent/.test(err.message), url);
        }
        assert.equal(t.requests, 0, 'nothing was counted');
        assert.equal(cdp.stats.evaluates, before, 'and nothing reached the page');
        assert.equal(cdp.stats.listCalls, 0, 'the transport did not even look for a tab');
        // the site\'s own origin goes
        const ok = await t.request(buildRequest({ site: SITE, path: '/x' }));
        assert.equal(ok.sent, true);
        assert.equal(t.requests, 1);
    });
    // a site that is known to call other origins (the 好货 page calls two more) may: the origins its own pages are known to call
    const haohuo = SITES.haohuo;
    const cdp = await fakeDevtools({ home: haohuo.home, withTab: true, request: contextOf(ACC_1) });
    const t = new PageTransport({ site: haohuo, endpoint: cdp.endpoint, openIfMissing: false, note() {} });
    try {
        const r = await t.request({ method: 'GET', url: 'https://ec.snssdk.com/product/getstock?id=1', headers: [], body: null, bodyType: null });
        assert.equal(r.sent, true);
        await assert.rejects(t.request({ method: 'GET', url: 'https://other.example/x', headers: [], body: null, bodyType: null }), /is not an origin the haohuo page calls/);
    } finally {
        t.close();
        await cdp.close();
    }
});
