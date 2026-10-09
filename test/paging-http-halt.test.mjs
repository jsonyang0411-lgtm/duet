// A read that fails over the HTTP transport (src/http-transport.mjs): the requests the reader had already started, which wait for their turn in the transport's pacing queue,
// are not sent — the reader tells the transport (readList / readNumberedPages `onHalt` → HttpTransport.halt) as soon as a page failed. The platform is a stand-in; every id and
// figure is made up.

import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { run as runHttp, fakeFetch, sessionAt, serve, get, transport, cookie, json } from './http-helpers.mjs';
import { BASE, COMMANDS, NOW, answer, slice, withRange } from './compass-product-list-fixtures.mjs';
import { AAVID, AWEME, GFV, PATHS, answerFor, range } from './overview-helpers.mjs';

// A test that waits for an answer nobody will give fails after 60 s instead of hanging the run.
const test = (name, fn) => nodeTest(name, { timeout: 60000 }, fn);

const wall = () => new Response(JSON.stringify({ st: 1, msg: 'too many requests' }), { status: 429, headers: { 'content-type': 'application/json' } });
const interval = { DY_HTTP_MIN_INTERVAL_MS: '60' };

// ---- compass product-list: the reader's own tests ----------------------------------------------------------------------------------------------------

test('compass product-list --all over HTTP: a wall on page 3 — pages 4, 5 and 6 were started before it was seen and wait in the pacing queue; none of them is sent', async () => {
    const file = sessionAt(['compass']);
    const asked = [];
    const f = fakeFetch(withRange(({ url }) => {
        const page = Number(url.searchParams.get('page_no'));
        asked.push(page);
        return page === 3 ? wall() : answer(slice((page - 1) * 10 + 1, page * 10, 200), 200, page, 10);
    }));
    const r = await runHttp([...BASE, '--all', '--concurrency', '4', '--transport', 'http', '--session-file', file], { fetch: f, env: interval, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(r.code, 76, r.err);
    assert.deepEqual(asked, [1, 2, 3], 'nothing reaches the platform after the wall answered');
    assert.equal(r.out, '', 'no rows');
});

test('compass product-list --all over HTTP: a platform refusal on page 2 stops the queued requests as well, and the error is page 2\'s', async () => {
    const file = sessionAt(['compass']);
    const asked = [];
    const f = fakeFetch(withRange(({ url }) => {
        const page = Number(url.searchParams.get('page_no'));
        asked.push(page);
        return page === 2 ? { st: 7, msg: 'refused' } : answer(slice((page - 1) * 10 + 1, page * 10, 200), 200, page, 10);
    }));
    const r = await runHttp([...BASE, '--all', '--concurrency', '4', '--transport', 'http', '--session-file', file], { fetch: f, env: interval, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /PLATFORM_ERROR.* page 2/);
    assert.deepEqual(asked, [1, 2]);
});

test('without a failure the pacing queue is untouched: every page is sent, in page order', async () => {
    const file = sessionAt(['compass']);
    const asked = [];
    const f = fakeFetch(withRange(({ url }) => {
        const page = Number(url.searchParams.get('page_no'));
        asked.push(page);
        return answer(slice((page - 1) * 10 + 1, page * 10, 60), 60, page, 10);
    }));
    const r = await runHttp([...BASE, '--all', '--concurrency', '4', '--transport', 'http', '--session-file', file], { fetch: f, env: { DY_HTTP_MIN_INTERVAL_MS: '20' }, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(asked, [1, 2, 3, 4, 5, 6]);
});

test('compass product-list --all over HTTP: a page that repeats the first row of page 1 ends the run, and the requests waiting in the pacing queue are not sent either', async () => {
    const file = sessionAt(['compass']);
    const asked = [];
    const f = fakeFetch(withRange(({ url }) => {
        const page = Number(url.searchParams.get('page_no'));
        asked.push(page);
        return answer(slice(page === 2 ? 1 : (page - 1) * 10 + 1, page === 2 ? 10 : page * 10, 200), 200, page, 10);
    }));
    const r = await runHttp([...BASE, '--all', '--concurrency', '4', '--transport', 'http', '--session-file', file], { fetch: f, env: interval, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /opens with the same first row as page 1/);
    assert.deepEqual(asked, [1, 2]);
});

test('compass product-list --all --format ndjson over HTTP, the reader of stdout slow: a wall on page 3 stops the queued requests AT ONCE — not when the reader has taken the lines of page 2', async () => {
    const file = sessionAt(['compass']);
    const asked = [];
    const f = fakeFetch(withRange(({ url }) => {
        const page = Number(url.searchParams.get('page_no'));
        asked.push(page);
        return page === 3 ? wall() : answer(slice((page - 1) * 10 + 1, page * 10, 200), 200, page, 10);
    }));
    const written = [];
    const held = [];
    // a pipe whose reader takes the lines of page 1 and then sits on the lines of page 2
    const stdout = { write: (text, callback) => { written.push(text); if (written.length === 2) held.push(callback); else setImmediate(callback, null); return true; } };
    const running = runHttp([...BASE, '--all', '--concurrency', '4', '--format', 'ndjson', '--transport', 'http', '--session-file', file], { fetch: f, env: interval, extra: { commands: COMMANDS, now: NOW, stdout } });
    const until = async (done) => { for (let waited = 0; !done() && waited < 5000; waited += 10) await new Promise((resolve) => setTimeout(resolve, 10)); };
    await until(() => asked.length >= 3 && held.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 500)); // long enough for the pages queued behind the wall to have had their turns (60 ms each) if they were going to be sent
    assert.equal(held.length, 1, 'the lines of page 2 are with the reader, which has not taken them');
    assert.deepEqual(asked, [1, 2, 3], 'the wall of page 3 is seen, and pages 4 and 5, which wait for their turns in the pacing queue, are not sent — though the read is still waiting for the reader');
    held.shift()(null);
    const r = await running;
    assert.equal(r.code, 76, r.err);
    assert.deepEqual(asked, [1, 2, 3]);
    const lines = written.join('').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    assert.equal(lines.length, 21, 'the rows of pages 1 and 2, and the summary');
    assert.deepEqual([lines.at(-1)._summary.error.code, lines.at(-1)._summary.error.exitCode, lines.at(-1)._summary.returned], ['RISK_CONTROL', 76, 20]);
});

// ---- the other three commands that read a few pages at a time pass the hook too ----------------------------------------------------------------------

/** The list pages a run asked for, over HTTP, when page 3 (the fourth for 抖店, which counts from 0) answers a wall. */
async function wallRun(argv, site, { wallPage, spec, session = {}, listPath, pageParam }) {
    const file = sessionAt([site], session);
    const asked = [];
    const f = fakeFetch(({ url }) => {
        if (url.pathname === listPath) {
            const page = Number(url.searchParams.get(pageParam));
            asked.push(page);
            if (page === wallPage) return wall();
        }
        return answerFor(site, { url: url.href, method: 'GET' }, spec);
    });
    const r = await runHttp([...argv, '--concurrency', '4', '--transport', 'http', '--session-file', file], { fetch: f, env: interval });
    return { r, asked };
}

test('fxg products and fxg products-tab over HTTP: a wall on page 3 — the pages queued behind it are not sent', async () => {
    for (const argv of [['fxg', 'products', '--page-size', '10'], ['fxg', 'products-tab', '--tab', 'all', '--page-size', '10']]) {
        const { r, asked } = await wallRun(argv, 'fxg', { wallPage: 3, spec: { fxg: range(1, 1000) }, listPath: PATHS.fxgList, pageParam: 'page' });
        assert.equal(r.code, 76, `${argv.join(' ')}: ${r.err}`);
        assert.deepEqual(asked, [0, 1, 2, 3], `${argv.join(' ')}: pages 4 and on reach nobody`);
        assert.equal(r.out, '');
    }
});

test('qianchuan plan-product-candidates over HTTP: a wall on page 3 — the pages queued behind it are not sent', async () => {
    const { r, asked } = await wallRun(['qianchuan', 'plan-product-candidates', '--aweme', AWEME, '--page-size', '10'], 'qianchuan', {
        wallPage: 3, spec: { qianchuan: range(1, 1000) }, session: { qianchuan: { aavid: AAVID, gfversion: GFV } }, listPath: PATHS.pickerList, pageParam: 'page',
    });
    assert.equal(r.code, 76, r.err);
    assert.deepEqual(asked, [1, 2, 3], 'pages 4 and on reach nobody');
    assert.equal(r.out, '');
});

// ---- the transport ----------------------------------------------------------------------------------------------------------------------------------

test('HttpTransport.halt: the requests waiting for their turn answer { sent: false } without reaching the platform and without waiting out their turns; later requests too; nothing is counted', async () => {
    const s = await serve((req, res) => json(res, { code: 0, data: [] }));
    try {
        const t = transport(s, [cookie('sid', 'FAKE-1')], { minIntervalMs: 300 });
        const began = performance.now();
        const asked = [0, 1, 2, 3].map((page) => t.request(get(s, '/api/list', { page })));
        const first = await asked[0];
        assert.equal(first.sent, true, 'the first request had its turn at once');
        t.halt('a page of this read failed');
        t.halt('another reason: the first one is the one kept');
        const rest = await Promise.all(asked.slice(1));
        const elapsed = performance.now() - began;
        for (const r of rest) {
            assert.equal(r.sent, false);
            assert.match(r.error, /halted — a page of this read failed/);
        }
        assert.equal(s.seen.length, 1, 'the platform saw the first request only');
        assert.equal(t.requests, 1, 'a request that was not sent is not counted');
        // three more turns of 300 ms each would take 900 ms; the turn that was already sleeping may finish its sleep (one pause at most), the others do not wait at all
        assert.ok(elapsed < 700, `the queue was drained at once, not turn by turn (${Math.round(elapsed)} ms)`);
        const again = performance.now();
        const late = await t.request(get(s, '/api/list', { page: 9 }));
        assert.equal(late.sent, false, 'a request made after the halt is not sent either');
        assert.ok(performance.now() - again < 100, 'and does not wait out a turn: a halted transport\'s turns do not wait');
        assert.equal(s.seen.length, 1);
        assert.deepEqual(late.signing.http, true, 'the answer has the shape of any other result');
    } finally { s.close(); }
});

test('HttpTransport.halt is never taken back, and a transport nobody halted keeps sending: halting is per transport', async () => {
    const s = await serve((req, res) => json(res, { code: 0, data: [] }));
    try {
        const a = transport(s, [cookie('sid', 'FAKE-1')]);
        const b = transport(s, [cookie('sid', 'FAKE-1')]);
        assert.equal(a.stopped, null);
        a.halt('first');
        assert.equal(a.stopped, 'first');
        a.halt('second');
        assert.equal(a.stopped, 'first', 'the first reason is the one kept');
        assert.equal((await a.request(get(s, '/api/list'))).sent, false);
        assert.equal((await b.request(get(s, '/api/list'))).sent, true, 'another transport is not touched');
        assert.equal(s.seen.length, 1);
    } finally { s.close(); }
});
