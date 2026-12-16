import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { main } from '../src/cli.mjs';
import crypto from 'node:crypto';
import { mediaRequest, pageRequest } from '../src/transport.mjs';
import {
    COMMAND_SCENARIOS, LOGID_LINE, NEW_WORDS, OLD_WORDS, PAGE_REQUEST_SCENARIOS, SCENARIOS, TRANSPORT_SCENARIOS, answering, asOnMain, base, okResult, pageRequestAsOnMain, pageRequestScenario, qc,
    recordAll, transportScenario,
} from './page-transport-differential.mjs';

// THE DIFFERENTIAL of the media-upload work on the page transport: EVERY EXISTING request stays byte for byte what it was at main a8ed545, before the transport grew `requestMedia`, `supportsBinary`
// and the page function `mediaRequest`. The digests in test/page-transport-differential.fixture.json were recorded from the source tree of that commit (`git archive a8ed545`; the header of
// page-transport-differential.mjs says how). They cover: the source text of the code that runs in the page and of the methods that existed (what is sent to the tab is built from it); every
// message to the DevTools connection in 23 scenarios (GET, POST with a JSON / form / raw / multipart body, unsigned, credentials, timeouts, every way a request fails); pageRequest run against a
// stand-in XMLHttpRequest for 13 payloads; and 13 commands through the real dispatch (materials, material-detail, material-rename, material-delete, material-tags-set, asset-upload-image) against
// the fake 千川 platform: the requests that left, stdout, stderr and the exit code. The test was written, and passed, BEFORE the transport was changed: it is the safety net the change was made
// under (a characterisation: there was no red state for it to have). Every id, name and number is made up.

const FIXTURE = JSON.parse(fs.readFileSync(new URL('./page-transport-differential.fixture.json', import.meta.url), 'utf8'));
let recorded;
const now = () => { recorded ??= recordAll(); return recorded; };

function differences(group) {
    return async () => {
        const got = await now();
        const different = [];
        for (const id of Object.keys(group)) {
            assert.ok(FIXTURE[id] !== undefined, `${id} is in the fixture`);
            assert.ok(got[id] !== undefined, `${id} ran`);
            if (JSON.stringify(got[id]) !== JSON.stringify(FIXTURE[id])) different.push(id);
        }
        return different;
    };
}

test('the fixture and the scenarios are the same set, and they cover the ways a request is made and fails, the sandbox battery and the commands', () => {
    assert.deepEqual(Object.keys(SCENARIOS).sort(), Object.keys(FIXTURE).filter((k) => k !== 'sources').sort());
    assert.ok(Object.keys(TRANSPORT_SCENARIOS).length >= 23, `${Object.keys(TRANSPORT_SCENARIOS).length} transport scenarios`);
    assert.ok(Object.keys(PAGE_REQUEST_SCENARIOS).length >= 13);
    assert.ok(Object.keys(COMMAND_SCENARIOS).length >= 13);
    // what was recorded is what the scenarios are meant to show
    for (const id of ['get/plain', 'post/json', 'post/form', 'post/raw', 'post/multipart', 'request/unsigned', 'request/credentials-include']) {
        assert.deepEqual(FIXTURE[id].calls.map((c) => c.method), ['Network.enable', 'Runtime.evaluate', 'Network.disable'], id);
        assert.equal(FIXTURE[id].outcome.value.status, 200, id);
        assert.equal(FIXTURE[id].requests, 1, id);
    }
    assert.deepEqual([FIXTURE['refused/foreign-origin'].calls, FIXTURE['refused/foreign-origin'].outcome.error.code, FIXTURE['refused/foreign-origin'].requests], [[], 'USAGE', 0]);
    assert.deepEqual([FIXTURE['refused/closed-connection'].calls, FIXTURE['refused/closed-connection'].outcome.error.code], [[], 'CDP_CLOSED']);
    assert.equal(FIXTURE['result/null'].outcome.error.code, 'PAGE_NO_RESULT');
    assert.equal(FIXTURE['evaluate/throws'].outcome.error.outcomeUnknown, true);
    assert.equal(FIXTURE['post/multipart'].calls[1].payload.multipart.parts.length, 4);
    assert.equal(FIXTURE['request/unsigned'].calls[1].payload.unsigned, true);
    assert.equal(FIXTURE['request/credentials-include'].calls[1].payload.withCredentials, true);
    assert.equal(FIXTURE['page/unsigned'].events.frames, 1);
    assert.equal(FIXTURE['cmd/upload-image-run'].requests.filter((r) => r.method === 'POST').length, 2, 'the upload and the bind');
    assert.deepEqual(FIXTURE['cmd/materials-bad-type'].requests, []);
});

test('the source text of the code that runs in the page (pageRequest, pageStateProbe), of describeSigning and of the methods PageTransport had is what it was: an expression for an existing request is built from it, so it is byte for byte the same', async () => {
    const got = (await now()).sources;
    assert.deepEqual(got, FIXTURE.sources);
    assert.ok(got.pageRequestLength > 1000 && Object.values(got.methods).every((d) => d !== null), 'and every method that existed is there');
});

test('every existing request goes through the page transport as it did: the same messages to the DevTools connection (digest and length of each expression, each payload), the same results and errors, the same counts and ledger', async () => {
    assert.deepEqual(await differences(TRANSPORT_SCENARIOS)(), [], 'the transport scenarios in which the transport differs from main a8ed545');
});

test('pageRequest, run against a stand-in XMLHttpRequest, opens, sets, sends and resolves exactly as it did, for every payload of the battery', async () => {
    assert.deepEqual(await differences(PAGE_REQUEST_SCENARIOS)(), [], 'the sandbox scenarios in which pageRequest differs from main a8ed545');
});

test('the commands that read and write the 素材 library send and print exactly what they did: requests (method, URL with its query, headers, body, multipart), stdout, stderr, exit code, waits', async () => {
    assert.deepEqual(await differences(COMMAND_SCENARIOS)(), [], 'the command scenarios in which a command differs from main a8ed545');
});

test('the one intended difference in what a command prints is pinned: the --type message of materials names audio now, and nothing else of that scenario moved', async () => {
    let err = '';
    const code = await main(['qianchuan', 'materials', '--type', 'gif'], { stdout: { write() {} }, stderr: { write: (s) => { err += s; } }, env: {}, makeTransport: () => { throw new Error('no transport for a usage error'); } });
    assert.equal(code, 2);
    assert.ok(err.includes(NEW_WORDS), err);
    assert.ok(!err.includes(OLD_WORDS), 'the old words are gone');
    assert.ok(asOnMain(err).includes(OLD_WORDS), 'and put back for the comparison with main');
    assert.deepEqual(FIXTURE['cmd/materials-bad-type'].requests, []);
});

// The second intended difference (2026-12, the shared change S1 of fxg stock-set / sku-list): an answered request also resolves `logId`, the value of the answer's x-tt-logid header.
test('the second intended difference is pinned: pageRequest has ONE more line than at main a8ed545 (logId from x-tt-logid), without it the source is what it was, and mediaRequest reads no such header', () => {
    const source = pageRequest.toString();
    assert.equal(source.split(LOGID_LINE).length - 1, 1, 'the line is there once');
    assert.equal(source.length - pageRequestAsOnMain().length, LOGID_LINE.length);
    assert.equal(pageRequestAsOnMain().length, FIXTURE.sources.pageRequestLength);
    assert.equal(crypto.createHash('sha256').update(pageRequestAsOnMain()).digest('base64url'), FIXTURE.sources.pageRequest);
    assert.ok(!pageRequestAsOnMain().includes('x-tt-logid'), 'the header is read in that line only');
    assert.ok(!mediaRequest.toString().includes('x-tt-logid'), 'a media request hands out no trace id');
});

test('pageRequest takes logId from the x-tt-logid header by its NAME: the value when the answer has it, null when it has none or an empty one; headerNames stays names', async () => {
    const withId = (await pageRequestScenario(base, { logIdHeader: '20261214TEST0001', raw: true })).result;
    assert.equal(withId.logId, '20261214TEST0001');
    assert.equal(withId.contentType, 'application/json', 'not the content type, which a stand-in that ignores the name would give');
    assert.deepEqual(withId.headerNames, ['content-type', 'x-vc-bdturing-parameters', 'x-tt-logid']);
    assert.ok(!JSON.stringify(withId.headerNames).includes('20261214TEST0001'));
    const none = (await pageRequestScenario(base, { raw: true })).result;
    assert.equal(none.logId, null);
    assert.deepEqual(none.headerNames, ['content-type', 'x-vc-bdturing-parameters']);
    assert.equal((await pageRequestScenario(base, { logIdHeader: '', raw: true })).result.logId, null, 'an empty header is no id');
    assert.equal((await pageRequestScenario(base, { unsigned: true, logIdHeader: '20261214TEST0001', raw: true })).result.logId, '20261214TEST0001', 'the unsigned context reads it the same way');
});

test('a request that was not answered has no logId key: error, timeout, abort, and nothing sent', async () => {
    for (const options of [{ event: 'error' }, { event: 'timeout' }, { event: 'abort' }, { openThrows: true }, { headerThrows: true }, { sendThrows: true }, { unsigned: true, openThrows: true }]) {
        const { result } = await pageRequestScenario(base, { ...options, logIdHeader: '20261214TEST0001', raw: true });
        assert.ok(!('logId' in result), JSON.stringify(options));
    }
    assert.ok(!('logId' in (await pageRequestScenario({ ...base, multipart: { parts: null } }, { logIdHeader: '20261214TEST0001', raw: true })).result), 'a multipart body that could not be built');
});

test('PageTransport.request hands the caller the logId the page resolved, as it is (a value, or null), and writes none of it to the ledger', async () => {
    const got = await transportScenario({ script: answering((p) => ({ ...okResult(JSON.parse(p.expression.slice(p.expression.indexOf(')(') + 2, -1)).url), logId: '20261214TEST0001' })), act: (t) => t.request(qc('/ad/api/x')) });
    assert.equal(got.outcome.value.logId, '20261214TEST0001');
    assert.equal(got.ledger.length, 1);
    assert.ok(!JSON.stringify(got.ledger).includes('20261214TEST0001') && !JSON.stringify(got.ledger).includes('logId'), 'the ledger has no trace id');
    const none = await transportScenario({ script: answering((p) => ({ ...okResult(JSON.parse(p.expression.slice(p.expression.indexOf(')(') + 2, -1)).url), logId: null })), act: (t) => t.request(qc('/ad/api/x')) });
    assert.equal(none.outcome.value.logId, null);
});

test('the digests are not vacuous: different requests have different digests, and a changed byte changes one', async () => {
    const digests = Object.entries(FIXTURE).filter(([id]) => TRANSPORT_SCENARIOS[id]).map(([, r]) => r.calls.find((c) => c.method === 'Runtime.evaluate')?.evalDigest).filter(Boolean);
    assert.ok(new Set(digests).size >= 12, `${new Set(digests).size} different expressions`);
    assert.notEqual(FIXTURE['get/plain'].calls[1].evalDigest, FIXTURE['get/with-headers'].calls[1].evalDigest, 'the same path with and without headers');
    assert.notEqual(FIXTURE['post/json'].calls[1].evalDigest, FIXTURE['post/raw'].calls[1].evalDigest, 'a JSON body or a raw one');
    assert.notEqual(FIXTURE['request/credentials-include'].calls[1].evalDigest, FIXTURE['request/credentials-same-origin'].calls[1].evalDigest, 'credentials or not');
    const same = (await now())['get/plain'];
    const tampered = structuredClone(same);
    tampered.calls[1].evalDigest = `${tampered.calls[1].evalDigest.slice(0, -1)}x`;
    assert.notEqual(JSON.stringify(tampered), JSON.stringify(FIXTURE['get/plain']), 'one changed character of a digest shows');
    assert.ok(new Set(Object.entries(FIXTURE).filter(([id]) => COMMAND_SCENARIOS[id]).map(([, r]) => r.stdout)).size >= 8, 'the commands print different things');
});
