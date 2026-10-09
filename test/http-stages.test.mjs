import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apiResult } from '../src/commands/api.mjs';
import { localRefusal } from '../src/http-transport.mjs';
import { readJson } from '../src/read.mjs';
import {
    brokenBody, cookie, deadSite, fakeFetch, get, json, post, run, serve, sessionAt, transport,
} from './http-helpers.mjs';

// Two questions this file pins down, both about WHAT WAS SENT:
//   1. Once a Response exists the request has reached the platform. A failure while reading its body is an incomplete
//      answer — sent, counted, recorded — and never "not sent".
//   2. A non-GET request that stops at the anti-forgery token step was not sent; the output says the request itself was
//      not sent, and the token request's status is never read as the request's status.

const ledgerOf = () => {
    const lines = [];
    return { lines, ledger: (l) => lines.push(l) };
};

// ---------------------------------------------------------------------------------------------------------------
// 1. A body that fails after the headers arrived
// ---------------------------------------------------------------------------------------------------------------

test('a body that fails with a TypeError or RangeError that has no cause is an incomplete answer: sent, counted, recorded', async () => {
    const s = await serve((req, res) => json(res, { code: 0 }));
    try {
        for (const error of [new TypeError('terminated'), new RangeError('stream failed')]) {
            const { lines, ledger } = ledgerOf();
            const fetchImpl = fakeFetch(() => brokenBody(error, { first: 'abc', headers: { 'set-cookie': 'rot=new1; Path=/' } }));
            const t = transport(s, [cookie('sid', 'FAKE-1')], { fetchImpl, ledger });
            const r = await t.request(get(s, '/list'));
            assert.equal(r.sent, true, `${error.name}: the request reached the platform`);
            assert.equal(r.status, 200);
            assert.deepEqual(r.incomplete, { reason: 'unreadable', bytesRead: 3 });
            assert.equal('text' in r, false, 'a half-read answer is not returned as text');
            assert.equal(r.networkError, undefined);
            assert.equal(t.requests, 1, 'counted');
            assert.deepEqual(lines.map((l) => [l.status, l.answered, l.event ?? null, l.purpose]),
                [[200, true, null, 'request'], [200, false, 'body-incomplete', 'request']], 'recorded when the answer arrived, then noted as incomplete');
            assert.equal(lines.filter((l) => !l.event).length, 1, 'the note is not a second request');
            assert.equal(t.jar.header(`${s.origin}/x`), 'sid=FAKE-1; rot=new1', 'cookies set in the headers are kept even though the body failed');
            await assert.rejects(readJson(t, s.site, get(s, '/list'), { what: 'list' }), (err) => {
                assert.equal(err.code, 'ANSWER_INCOMPLETE', 'never NOT_SENT');
                assert.equal(err.exitCode, 1);
                assert.match(err.message, /the platform answered HTTP 200 but the answer could not be read completely \(unreadable, 3 bytes read\); the request reached the platform/);
                assert.match(err.hint, /read the object back/i);
                return true;
            });
        }
    } finally { s.close(); }
});

test('a body cut by the peer, a stalled body and an undecodable body each say what happened and keep sent:true', async () => {
    const s = await serve((req, res) => {
        if (req.url.startsWith('/cut')) { res.writeHead(200, { 'content-type': 'application/json', 'content-length': '1000' }); res.write('{"a":'); setTimeout(() => res.destroy(), 20); return; }
        if (req.url.startsWith('/stall')) { res.writeHead(200, { 'content-type': 'application/json' }); res.write('{"a":'); return; }
        if (req.url.startsWith('/badgzip')) { res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' }); res.end('this is not gzip data at all'); return; }
        return json(res, { code: 0 });
    });
    // The stalled body times out when THIS TEST says so, once the headers of the answer have come. A timer of a few hundred milliseconds
    // cannot promise that the headers beat it when the machine is busy — and then there are no headers, which is another case (timedOut,
    // no status) that this test is not about. The signal is what the transport's own AbortSignal.timeout(...) would have been.
    const realTimeout = AbortSignal.timeout;
    const clock = new AbortController();
    try {
        const { lines, ledger } = ledgerOf();
        const t = transport(s, [cookie('sid', 'FAKE-1')], { ledger });
        const cut = await t.request(get(s, '/cut'));
        assert.deepEqual([cut.sent, cut.status, cut.incomplete], [true, 200, { reason: 'connection-lost', errorText: 'UND_ERR_SOCKET', bytesRead: 5 }]);
        AbortSignal.timeout = () => clock.signal;
        const stalled = t.request(get(s, '/stall'));
        for (let i = 0; i < 500 && lines.filter((l) => !l.event).length < 2; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
        assert.equal(lines.filter((l) => !l.event).length, 2, 'the headers of the stalled answer came: it is on record');
        clock.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
        const stall = await stalled;
        AbortSignal.timeout = realTimeout;
        assert.deepEqual([stall.sent, stall.status, stall.incomplete.reason], [true, 200, 'timed-out']);
        assert.ok([0, 5].includes(stall.incomplete.bytesRead), `what had come when the timeout fired is timing: none of it or all of it (${stall.incomplete.bytesRead})`);
        assert.equal(stall.timedOut, undefined, 'the headers were an answer; it is the body that timed out');
        const gz = await t.request(get(s, '/badgzip'));
        assert.deepEqual([gz.sent, gz.status, gz.incomplete], [true, 200, { reason: 'undecodable', errorText: 'Z_DATA_ERROR', bytesRead: 0 }]);
        assert.equal(t.requests, 3);
        assert.deepEqual(lines.filter((l) => !l.event).map((l) => [l.status, l.answered]), [[200, true], [200, true], [200, true]], 'three requests on record');
        assert.deepEqual(lines.filter((l) => l.event).map((l) => [l.event, l.reason]),
            [['body-incomplete', 'connection-lost'], ['body-incomplete', 'timed-out'], ['body-incomplete', 'undecodable']]);
        // Nothing was retried: the server saw each request once.
        assert.deepEqual(s.seen.map((x) => x.url), ['/cut', '/stall', '/badgzip']);
    } finally { AbortSignal.timeout = realTimeout; s.close(); }
});

test('an answer over the size cap is incomplete, not "no answer" and not answered', async () => {
    const s = await serve((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('x'.repeat(5000)); });
    try {
        const { lines, ledger } = ledgerOf();
        const t = transport(s, [cookie('sid', 'FAKE-1')], { maxBytes: 1000, ledger });
        const r = await t.request(get(s, '/big'));
        assert.equal(r.sent, true);
        assert.equal(r.status, 200);
        assert.equal(r.incomplete.reason, 'too-large');
        assert.equal(r.incomplete.limit, 1000);
        assert.ok(r.incomplete.bytesRead >= 1000);
        assert.equal(r.networkError, undefined);
        assert.deepEqual(lines.map((l) => [l.answered, l.event ?? null, l.reason ?? null]), [[true, null, null], [false, 'body-incomplete', 'too-large']]);
        await assert.rejects(readJson(t, s.site, get(s, '/big'), { what: 'list' }), (err) => err.code === 'ANSWER_INCOMPLETE' && /larger than 1000 bytes/.test(err.message));
    } finally { s.close(); }
});

test('a wall is still a wall when its body could not be read: 429 with a broken body is RISK_CONTROL, not incomplete', async () => {
    const s = await serve((req, res) => json(res, { code: 0 }));
    try {
        const fetchImpl = fakeFetch(() => brokenBody(new TypeError('terminated'), { status: 429 }));
        const t = transport(s, [cookie('sid', 'FAKE-1')], { fetchImpl });
        await assert.rejects(readJson(t, s.site, get(s, '/list'), { what: 'list' }), (err) => err.code === 'RISK_CONTROL' && err.exitCode === 76);
        const viaHeader = fakeFetch(() => brokenBody(new TypeError('terminated'), { headers: { 'x-vc-bdturing-parameters': '{}' } }));
        const t2 = transport(s, [cookie('sid', 'FAKE-1')], { fetchImpl: viaHeader });
        await assert.rejects(readJson(t2, s.site, get(s, '/list'), { what: 'list' }), (err) => err.code === 'RISK_CONTROL');
    } finally { s.close(); }
});

test('a redirect is judged from its headers: its body is not read, so a stalled redirect body cannot hang or break the answer', async () => {
    const s = await serve((req, res) => { res.writeHead(302, { location: '/login/common' }); res.write('partial'); /* never ends */ });
    try {
        const t = transport(s, [cookie('sid', 'FAKE-1')]);
        const r = await t.request(get(s, '/x'), { timeoutMs: 3000 });
        assert.equal(r.sent, true);
        assert.equal(r.status, 302);
        assert.equal(r.incomplete, undefined);
        assert.equal(r.text, '');
        assert.equal(r.redirect.location, `${s.origin}/login/common`);
        await assert.rejects(readJson(t, s.site, get(s, '/x'), { what: 'list' }), (err) => err.code === 'SESSION_EXPIRED');
    } finally { s.close(); }
});

test('an incomplete answer is never retried and never sent through a page: one request, exit 1, the browser untouched', async () => {
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(() => brokenBody(new TypeError('terminated')));
    const r = await run(['fxg', 'products', '--transport', 'http', '--session-file', file, '--page-size', '5'], { fetch });
    assert.equal(r.code, 1);
    assert.match(r.err, /ANSWER_INCOMPLETE.*HTTP 200 but the answer could not be read completely/);
    assert.doesNotMatch(r.err, /NOT_SENT|CDP_UNREACHABLE/);
    assert.match(r.err, /this run had sent 1 platform request when it stopped/, 'the request that was cut counts');
    assert.equal(fetch.calls.length, 1, 'not retried');
    assert.equal(r.out, '');
});

test('a listing stops at the page whose answer was cut; the pages before it are not returned as if complete', async () => {
    const file = sessionAt(['fxg']);
    const page = (n) => ({ st: 0, code: 0, msg: '', total: 10, page: n, size: 2, data: [{ product_id: `p${n}a` }, { product_id: `p${n}b` }] });
    const fetch = fakeFetch(({ url, n }) => (n === 2 ? brokenBody(new RangeError('stream failed')) : page(Number(url.searchParams.get('page')))));
    const r = await run(['fxg', 'products', '--transport', 'http', '--session-file', file, '--page-size', '2'], { fetch });
    assert.equal(r.code, 1);
    assert.match(r.err, /ANSWER_INCOMPLETE/);
    assert.match(r.err, /this run had sent 2 platform requests when it stopped/);
    assert.equal(fetch.calls.length, 2, 'no third page');
    assert.equal(r.out, '', 'no partial result is printed');
});

test('api reports a cut answer as possibly acted on: the request reached the platform, so read back before sending again', async () => {
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(({ url }) => (url.pathname === '/getSecsdkCsrfToken'
        ? new Response(null, { status: 204, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } })
        : brokenBody(new TypeError('terminated'), { first: '{"code":' })));
    const r = await run(['api', '--site', 'fxg', '--path', '/some/write', '--body', '{"a":1}', '--transport', 'http', '--session-file', file, '--execute'], { fetch });
    assert.equal(r.code, 1);
    assert.match(r.err, /\[OUTCOME_UNKNOWN\] the request reached the platform \(HTTP 200\) but the answer could not be read completely/);
    assert.match(r.err, /Read the object back before sending again/);
    const res = r.json();
    assert.equal(res.sent, true);
    assert.equal(res.answered, false);
    assert.equal(res.httpStatus, 200);
    assert.deepEqual(res.incomplete, { reason: 'unreadable', bytesRead: 8 });
    assert.equal(res.response, undefined);
    assert.equal(res.transport.platformRequests, 2, 'the token request and the cut request');
    assert.equal(fetch.calls.filter((c) => c.method === 'POST').length, 1, 'the POST was sent once and not repeated');
});

// ---------------------------------------------------------------------------------------------------------------
// 1b. "Not sent" is known, not guessed from the shape of an error
// ---------------------------------------------------------------------------------------------------------------

test('what fetch would refuse is caught before it is handed over; what it throws afterwards is not called "not sent"', async () => {
    const s = await serve((req, res) => json(res, { code: 0 }));
    try {
        const { lines, ledger } = ledgerOf();
        // Refused by us, before fetch: a header value with a newline (the cookie), a body on a HEAD, credentials in the URL.
        const bad = transport(s, [cookie('sid', 'a\nb=FAKE-SECRET')], { ledger });
        const r = await bad.request(get(s, '/x'));
        assert.equal(r.sent, false);
        assert.match(r.error, /refused locally before sending \(an invalid character in the value of the cookie header\)/);
        assert.doesNotMatch(JSON.stringify(r), /FAKE-SECRET/);
        const ok = transport(s, [cookie('sid', 'FAKE-1')], { ledger });
        const head = await ok.request({ method: 'HEAD', url: `${s.origin}/x`, headers: [], body: 'x' });
        assert.equal(head.sent, false);
        assert.match(head.error, /a body on a HEAD/);
        await assert.rejects(ok.request({ method: 'GET', url: s.origin.replace('http://', 'http://user:pw@') + '/x', headers: [], body: null }), /carries credentials/);
        assert.equal(bad.requests + ok.requests, 0);
        assert.deepEqual(lines, []);
        assert.equal(s.seen.length, 0);

        // A TypeError with no cause that fetch throws by itself was NOT positively known to be unsent: it may have
        // failed after dispatch. The safe reading is "sent, outcome unknown", counted and recorded.
        const odd = transport(s, [cookie('sid', 'FAKE-1')], { fetchImpl: async () => { throw new TypeError('something odd'); }, ledger });
        const o = await odd.request(get(s, '/x'));
        assert.equal(o.sent, true);
        assert.equal(o.networkError, true);
        assert.equal(odd.requests, 1);
        assert.deepEqual(lines.map((l) => [l.status, l.answered]), [[null, false]]);
    } finally { s.close(); }
});

// ---------------------------------------------------------------------------------------------------------------
// 2. The anti-forgery token step and the request are different things
// ---------------------------------------------------------------------------------------------------------------

test('a token step that gets no answer stops the request: sent false, stage and the token request\'s own result, one request counted', async () => {
    const s = await serve((req, res) => { if (req.method === 'HEAD') return req.socket.destroy(); return json(res, { code: 0 }); });
    try {
        const { lines, ledger } = ledgerOf();
        const t = transport(s, [cookie('sid', 'FAKE-1')], { ledger });
        const r = await t.request(post(s, '/stock/manage/list'));
        assert.equal(r.sent, false, 'the request itself was not sent');
        assert.equal(r.stage, 'csrf-handshake');
        assert.match(r.error, /the anti-forgery token step did not complete, so the request itself was not sent/);
        assert.equal(r.handshake.sent, true, 'the token request was sent');
        assert.equal(r.handshake.networkError, true);
        assert.equal(r.status, undefined, 'no top-level status: the token request\'s status is not the request\'s');
        assert.deepEqual(s.seen.map((x) => x.method), ['HEAD'], 'the POST never went out');
        assert.equal(t.requests, 1);
        assert.equal(t.describe().csrfHandshakes, 1);
        assert.deepEqual(lines.map((l) => l.purpose), ['csrf-handshake'], 'the ledger has no line for a request that was not sent');
        await assert.rejects(readJson(t, s.site, post(s, '/stock/manage/list'), { what: 'stock' }), (err) => {
            assert.equal(err.code, 'NO_ANSWER');
            assert.match(err.message, /stock \(anti-forgery token step; the request itself was not sent\): no answer \(network error/);
            return true;
        });
    } finally { s.close(); }
});

test('a wall or a login redirect at the token step is reported as such, with the request marked not sent', async () => {
    // The token request is built by the transport and carries none of the caller's headers, so the server is switched
    // from outside between the two cases.
    let mode = 'wall';
    const s = await serve((req, res) => {
        if (mode === 'wall') return json(res, {}, 429);
        res.writeHead(302, { location: '/login/common' });
        return res.end();
    });
    try {
        const t = transport(s, [cookie('sid', 'FAKE-1')]);
        await assert.rejects(readJson(t, s.site, post(s, '/x'), { what: 'list' }), (err) => {
            assert.equal(err.code, 'RISK_CONTROL');
            assert.equal(err.exitCode, 76);
            assert.match(err.message, /anti-forgery token step; the request itself was not sent/);
            return true;
        });
        mode = 'login';
        const t2 = transport(s, [cookie('sid', 'FAKE-1')]);
        await assert.rejects(readJson(t2, s.site, post(s, '/x'), { what: 'list' }), (err) => {
            assert.equal(err.code, 'SESSION_EXPIRED');
            assert.equal(err.exitCode, 77);
            assert.match(err.message, /anti-forgery token step; the request itself was not sent/);
            return true;
        });
        assert.ok(s.seen.every((x) => x.method === 'HEAD'), 'no POST was sent in either case');
    } finally { s.close(); }
});

test('a token request that could not be sent at all says both: it and the request itself were not sent', async () => {
    const s = deadSite(); // nothing listens there: the connection is refused (see deadSite)
    const t = transport(s, [cookie('sid', 'FAKE-1')]);
    const r = await t.request(post(s, '/x'));
    assert.equal(r.sent, false);
    assert.equal(r.stage, 'csrf-handshake');
    assert.equal(r.handshake.sent, false);
    assert.equal(t.requests, 0, 'a refused connection counts for nothing');
    assert.equal(t.describe().csrfHandshakes, 0);
    await assert.rejects(readJson(t, s.site, post(s, '/x'), { what: 'list' }), (err) => {
        assert.equal(err.code, 'NOT_SENT');
        assert.match(err.message, /the anti-forgery token request could not be sent \(.*ECONNREFUSED.*\); the request itself was not sent either/);
        return true;
    });
});

test('when the request does go out, its status is its own and the token step is reported beside it', async () => {
    const s = await serve((req, res) => {
        if (req.method === 'HEAD') { res.writeHead(204, { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' }); return res.end(); }
        return json(res, { code: 0, data: [] }, 200);
    });
    try {
        const t = transport(s, [cookie('sid', 'FAKE-1')]);
        const first = await t.request(post(s, '/x'));
        assert.equal(first.status, 200, 'the POST\'s status, not the token request\'s 204');
        assert.deepEqual(first.handshake, { status: 204, tokenIssued: true });
        assert.equal(first.stage, undefined);
        const second = await t.request(post(s, '/x'));
        assert.equal(second.handshake, undefined, 'the token is kept for the run: no second token request, nothing to report');
        assert.equal(t.requests, 3);
        assert.equal(t.describe().csrfHandshakes, 1);
    } finally { s.close(); }
});

test('a site that issues no token: the request goes without one and the token step\'s status is reported as the token step\'s', async () => {
    const s = await serve((req, res) => (req.method === 'HEAD' ? json(res, {}, 404) : json(res, { code: 0 })));
    try {
        const t = transport(s, [cookie('sid', 'FAKE-1')]);
        const r = await t.request(post(s, '/x'));
        assert.equal(r.status, 200);
        assert.deepEqual(r.handshake, { status: 404, tokenIssued: false });
    } finally { s.close(); }
});

test('api: a token step that stopped the request has its own block, no top-level status, and exit codes for what it was', async () => {
    const file = sessionAt(['fxg']);
    const args = ['api', '--site', 'fxg', '--path', '/some/write', '--body', '{"a":1}', '--transport', 'http', '--session-file', file, '--execute'];

    const reset = fakeFetch(() => { throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('reset'), { code: 'ECONNRESET' }) }); });
    const a = await run(args, { fetch: reset });
    assert.equal(a.code, 1);
    assert.match(a.err, /\[NOT_SENT\] the request itself was not sent: the anti-forgery token step got no answer/);
    const ra = a.json();
    assert.equal(ra.sent, false);
    assert.equal(ra.stage, 'csrf-handshake');
    assert.equal(ra.httpStatus, null, 'the token request\'s status is not reported as the request\'s');
    assert.equal(ra.handshake.sent, true);
    assert.equal(ra.handshake.answered, false);
    assert.equal(ra.handshake.stop, 'no-answer');
    assert.equal(ra.transport.platformRequests, 1);
    assert.equal(ra.transport.csrfHandshakes, 1);
    assert.equal(reset.calls.length, 1, 'no POST, no retry');

    const wall = fakeFetch(() => new Response(null, { status: 429 }));
    const b = await run(args, { fetch: wall });
    assert.equal(b.code, 76);
    assert.match(b.err, /\[RISK_CONTROL\].*Stop sending requests/);
    assert.equal(b.json().handshake.httpStatus, 429);
    assert.equal(b.json().handshake.stop, 'wall');
    assert.equal(b.json().httpStatus, null);
    assert.equal(wall.calls.length, 1);

    const login = fakeFetch(() => new Response(null, { status: 302, headers: { location: 'https://fxg.jinritemai.com/login/common?x=SECRET-Q' } }));
    const c = await run(args, { fetch: login });
    assert.equal(c.code, 77);
    assert.doesNotMatch(c.out + c.err, /SECRET-Q/);
    assert.deepEqual(c.json().handshake.redirect, { status: 302, location: 'https://fxg.jinritemai.com/login/common' });
    assert.equal(c.json().handshake.stop, 'login', 'answered:true beside sent:false is not a usable token — the stop kind says why');
    assert.equal(c.json().handshake.answered, true);
    assert.equal(c.json().sent, false);
    assert.equal(login.calls.length, 1);
});

test('api: when the request goes out, httpStatus is the POST\'s and the token step is a separate block', async () => {
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(({ url }) => (url.pathname === '/getSecsdkCsrfToken'
        ? new Response(null, { status: 204, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } })
        : { code: 0, msg: 'ok', data: {} }));
    const r = await run(['api', '--site', 'fxg', '--path', '/some/read', '--body', '{"a":1}', '--transport', 'http', '--session-file', file, '--execute'], { fetch });
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.sent, undefined, 'the normal shape is unchanged');
    assert.equal(res.httpStatus, 200);
    assert.deepEqual(res.handshake, { httpStatus: 204, tokenIssued: true });
    assert.equal(res.transport.platformRequests, 2);
    assert.equal(res.transport.csrfHandshakes, 1);
});

test('a named command that stops at the token step says so, counts the token request apart, and sends nothing else', async () => {
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(() => new Response(null, { status: 302, headers: { location: 'https://fxg.jinritemai.com/login/common' } }));
    const r = await run(['fxg', 'stock', '--transport', 'http', '--session-file', file], { fetch });
    assert.equal(r.code, 77);
    assert.match(r.err, /SESSION_EXPIRED.*anti-forgery token step; the request itself was not sent/);
    assert.match(r.err, /this run had sent 1 platform request when it stopped \(1 of them an anti-forgery token request\)/);
    assert.equal(fetch.calls.length, 1);
    assert.equal(fetch.calls[0].method, 'HEAD');
});

test('api: a good token step followed by a request that loses its answer is outcome-unknown, with the token step shown apart', async () => {
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(({ url }) => {
        if (url.pathname === '/getSecsdkCsrfToken') return new Response(null, { status: 204, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } });
        throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('reset'), { code: 'ECONNRESET' }) });
    });
    const r = await run(['api', '--site', 'fxg', '--path', '/some/write', '--body', '{"a":1}', '--transport', 'http', '--session-file', file, '--execute'], { fetch });
    assert.equal(r.code, 1);
    assert.match(r.err, /\[OUTCOME_UNKNOWN\] the request was handed to the network and failed at the network level \(ECONNRESET\) without an answer/);
    const res = r.json();
    assert.equal(res.sent, true, 'the POST left; whether it arrived is not known');
    assert.equal(res.answered, false);
    assert.deepEqual(res.handshake, { httpStatus: 204, tokenIssued: true });
    assert.equal(res.httpStatus, undefined, 'no status is invented for the request');
    assert.equal(res.transport.platformRequests, 2);
    assert.equal(fetch.calls.filter((c) => c.method === 'POST').length, 1, 'not retried');
});

test('a request is on record the moment its answer arrives: an interrupted run has still sent it', async () => {
    const s = await serve((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.write('{"a":'); /* the body never ends */ });
    // The timeout is fired by this test, after it has looked at a run whose body is still coming (a timer cannot promise that the
    // headers beat it, nor that the look comes before it, when the machine is busy).
    const realTimeout = AbortSignal.timeout;
    const clock = new AbortController();
    AbortSignal.timeout = () => clock.signal;
    try {
        const { lines, ledger } = ledgerOf();
        const t = transport(s, [cookie('sid', 'FAKE-1')], { ledger });
        let settled = false;
        const pending = t.request(get(s, '/stall')).then((r) => { settled = true; return r; });
        for (let i = 0; i < 500 && lines.length === 0; i += 1) await new Promise((r) => setTimeout(r, 10));
        assert.equal(settled, false, 'the body is still being read');
        assert.equal(t.requests, 1, 'counted although the body has not finished');
        assert.deepEqual(lines.map((l) => [l.status, l.answered, l.event ?? null]), [[200, true, null]], 'on the ledger already');
        clock.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
        const r = await pending;
        AbortSignal.timeout = realTimeout;
        assert.equal(r.incomplete.reason, 'timed-out');
        assert.equal(t.requests, 1, 'the body failing does not count the request twice');
        assert.deepEqual(lines.map((l) => l.event ?? null), [null, 'body-incomplete']);
    } finally { AbortSignal.timeout = realTimeout; s.close(); }
});

test('what fetch would refuse is judged by building the Request it would build: any rejection there is "not sent", nothing after it is', async () => {
    const s = await serve((req, res) => json(res, { code: 0 }));
    const RealRequest = globalThis.Request;
    try {
        const { lines, ledger } = ledgerOf();
        // A rejection the explicit checks do not know about, raised when the Request is built.
        globalThis.Request = class extends RealRequest {
            constructor(url, init) {
                if (init?.headers?.['x-odd'] !== undefined) throw new TypeError('odd header: FAKE-SECRET-IN-MESSAGE');
                super(url, init);
            }
        };
        const t = transport(s, [cookie('sid', 'FAKE-1')], { ledger });
        const r = await t.request({ method: 'GET', url: `${s.origin}/x`, headers: [['x-odd', '1']], body: null });
        assert.equal(r.sent, false);
        assert.match(r.error, /refused locally before sending \(the Request could not be built\)/);
        assert.doesNotMatch(JSON.stringify(r), /FAKE-SECRET/, 'the rejection\'s message is never repeated');
        assert.equal(t.requests, 0);
        assert.deepEqual(lines, []);
        assert.equal(s.seen.length, 0);
    } finally { globalThis.Request = RealRequest; s.close(); }
});

test('localRefusal names the part it refuses, never quotes a value, and does not crash on a value that is not a string', () => {
    assert.equal(localRefusal('GET', { 'x-a': 'ok', cookie: 'a=b' }, null), null);
    assert.equal(localRefusal('POST', { 'x-a': 'plain' }, '{}'), null);
    assert.equal(localRefusal('GET', {}, 'x'), 'a body on a GET');
    assert.equal(localRefusal('HEAD', {}, ''), 'a body on a HEAD');
    assert.equal(localRefusal('GET', { 'bad name': 'v' }, null), 'an invalid header name');
    assert.equal(localRefusal('GET', { cookie: 'a\nb=SECRET' }, null), 'an invalid character in the value of the cookie header');
    assert.equal(localRefusal('GET', { cookie: 'a=你好' }, null), 'an invalid character in the value of the cookie header');
    for (const bad of [undefined, null, 5, {}]) {
        assert.equal(localRefusal('GET', { 'x-a': bad }, null), 'a value that is not a string in the x-a header');
    }
    assert.doesNotMatch(String(localRefusal('GET', { cookie: 'a\nb=SECRET' }, null)), /SECRET/);
});

test('readJson and api judge the same stopped token step the same way: one classification, two renderings', async () => {
    let mode = 'reset';
    const s = await serve((req, res) => {
        if (mode === 'reset') return req.socket.destroy();
        if (mode === 'wall') return json(res, {}, 429);
        if (mode === 'login') { res.writeHead(302, { location: '/login/common?x=SECRET-Q' }); return res.end(); }
        res.writeHead(302, { location: '/somewhere/else' });
        return res.end();
    });
    const request = post(s, '/some/write');
    const cases = [
        // mode, readJson code, api exit, api warning
        ['reset', 'NO_ANSWER', 1, /\[NOT_SENT\] the request itself was not sent: the anti-forgery token step got no answer/],
        ['wall', 'RISK_CONTROL', 76, /\[RISK_CONTROL\].*at the anti-forgery token step; the request itself was not sent/],
        ['login', 'SESSION_EXPIRED', 77, /\[SESSION_EXPIRED\] the anti-forgery token request came from a login page/],
        ['elsewhere', 'UNEXPECTED_REDIRECT', 1, /\[NOT_SENT\] the request itself was not sent: the anti-forgery token step was redirected to .*\/somewhere\/else/],
    ];
    try {
        for (const [m, code, exit, warning] of cases) {
            mode = m;
            const t = transport(s, [cookie('sid', 'FAKE-1')]);
            await assert.rejects(readJson(t, s.site, request, { what: 'w' }), (err) => {
                assert.equal(err.code, code, `${m}: readJson`);
                assert.match(err.message, /the request itself was not sent/);
                assert.doesNotMatch(err.message, /SECRET-Q/);
                return true;
            });
            const out = apiResult(s.site, request, await transport(s, [cookie('sid', 'FAKE-1')]).request(request));
            assert.equal(out.exitCode, exit, `${m}: api`);
            assert.match(out.warning, warning);
            assert.equal(out.result.sent, false);
            assert.equal(out.result.httpStatus, null);
        }
        // and a token request that could not be sent at all (a site nothing listens on — not the server just closed, whose kept-alive
        // sockets the client may still hold: a request on one of those is answered by a close, "sent, no answer", not by a refusal)
        const dead = deadSite();
        const t = transport(dead, [cookie('sid', 'FAKE-1')]);
        await assert.rejects(readJson(t, dead.site, post(dead, '/some/write'), { what: 'w' }), (err) => err.code === 'NOT_SENT');
        assert.throws(() => apiResult(s.site, request, { sent: false, stage: 'csrf-handshake', handshake: { sent: false, error: 'ECONNREFUSED: the connection could not be made' } }), (err) => err.code === 'NOT_SENT' && /the request itself was not sent either/.test(err.message));
    } finally { s.close(); }
});
