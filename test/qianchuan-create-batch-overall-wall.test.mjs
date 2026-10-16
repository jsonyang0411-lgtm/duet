import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as batch from '../src/commands/qianchuan/plan-create-batch.mjs';
import { AAVID, OTHER_SHOP, SHOP } from './qianchuan-create-batch-helpers.mjs';
import { OP_PATH, P, PRODUCTS, createsOf, freshOverallBatch, makeGoBatchOverall, overallCompactFlags, planIdOf } from './qianchuan-create-batch-overall-helpers.mjs';

// A WALL (76) OR A LOST LOGIN (77) STOPS EVERYTHING AT ONCE — the batch's own reads of the plan listings included. With --compare-listings per-batch the batch reads the six listings once more after its last
// create (or after its stop); a wall or a lost login that a target MET — whether its run threw it or came back with it as its `stop` — must not be followed by that read, and a wall or a lost login that the
// final read itself meets is said like any other (the standard line, the exit code). Every id, name and number here is made up.

const go = makeGoBatchOverall(batch);
const PAUSE = ['--execute', '--pause-after-create'];
const FAST = ['--wait-between', '0'];
const ONCE = ['--compare-listings', 'per-batch'];
const rawStatus = (req, status, text = '{}') => ({ __raw: { sent: true, status, responseURL: req.url.href, contentType: 'application/json', text, headerNames: [] } });
const LOGIN_LOST = { status_code: 40101, message: '登录信息已失效，请重新登录' };
const isWrite = (s) => s.method === 'POST' && (s.path === P.create || s.path === OP_PATH);
/** The requests sent after the last WRITE request of the run (a wall or a login met by a write is the last thing the platform is asked). */
const afterLastWrite = (r) => {
    const last = r.factory.sent.map(isWrite).lastIndexOf(true);
    return r.factory.sent.slice(last + 1).map((s) => `${s.method} ${s.path}`);
};
const listReads = (r) => r.factory.sent.filter((s) => s.method === 'POST' && s.path === P.list).length;

for (const [mode, code, kind] of [['wall', 76, 'wall'], ['login', 77, 'login']]) {
    test(`a ${mode} met by the SECOND create (its run comes back with it as its stop): exit ${code}, nothing is asked of the platform after it — no read of the listings — and the standard line is said`, async () => {
        const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE], freshOverallBatch({ createModes: ['ok', mode] }));
        assert.equal(r.code, code, r.err);
        assert.deepEqual(afterLastWrite(r), [], 'not one request after the write that was walled');
        assert.equal(listReads(r), 6, 'the six listings were read once, before the first send: the baseline and nothing more');
        assert.equal(r.json().stop.kind, kind);
        assert.equal(Object.hasOwn(r.json(), 'listingCheck'), false, 'no comparison was made');
        assert.doesNotMatch(r.err, /\[BATCH_LISTINGS\]/);
        assert.equal(createsOf(r).length, 2);
        assert.deepEqual(r.json().targets.map((t) => t.status), ['CREATED_AND_PAUSED', 'NOT_VERIFIED', 'NOT_ATTEMPTED']);
    });
}

test('a wall met by the SECOND PAUSE (the create was answered, the plan exists): exit 76, no read of the listings after it, and the plan is named as existing with a state that is not known', async () => {
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE], freshOverallBatch({ pauseModes: ['ok', 'wall'] }));
    assert.equal(r.code, 76, r.err);
    assert.deepEqual(afterLastWrite(r), []);
    assert.equal(listReads(r), 6);
    assert.equal(r.json().exists.find((e) => e.n === 2).adId, planIdOf(2));
    assert.match(r.err, /^\[RISK_CONTROL\] .*Stop sending requests to this platform and do not retry/m);
});

test('a wall that a READ of target 2 THROWS after its create (the detail read-back answers 429): exit 76 and not one more request — no final read', async () => {
    let walled = false;
    let after = 0;
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE], freshOverallBatch(), {
        override: (req) => {
            if (walled) { after += 1; return undefined; }
            if (req.method === 'GET' && req.url.pathname === P.detail && req.url.searchParams.get('adid') === planIdOf(2)) { walled = true; return rawStatus(req, 429); }
            return undefined;
        },
    });
    assert.equal(r.code, 76, r.err);
    assert.equal(after, 0);
    assert.equal(Object.hasOwn(r.json(), 'listingCheck'), false);
});

test('a wall that a read at the START of target 2\'s run throws (before anything of it is sent): exit 76 and not one more request', async () => {
    let reads = 0;
    let walled = false;
    let after = 0;
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE], freshOverallBatch(), {
        override: ({ method, url, body }) => {
            if (walled) { after += 1; return undefined; }
            if (method === 'POST' && url.pathname === P.productDetail && body.productIds.includes(PRODUCTS[1])) {
                reads += 1;
                if (reads === 2) { walled = true; return rawStatus({ url }, 429); }
            }
            return undefined;
        },
    });
    assert.equal(r.code, 76, r.err);
    assert.equal(after, 0);
    assert.equal(createsOf(r).length, 1, 'target 1 only');
});

test('a wall met by the FINAL read of the listings: exit 76, the standard wall line is said, the result says what was made and that the comparison was NOT made, and the note "batch done" is not said', async () => {
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE], freshOverallBatch(), {
        override: (req, s) => (req.url.pathname === P.list && s.createCalls >= 3 && s.pauseCalls >= 3 ? rawStatus(req, 429) : undefined),
    });
    assert.equal(r.code, 76, r.err);
    assert.match(r.err, /^\[RISK_CONTROL\] .*Stop sending requests to this platform and do not retry/m);
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(r.json().stop.requestSent, false, 'it was a read that was walled: no write was in flight');
    assert.deepEqual([r.json().listingCheck.made, r.json().listingCheck.error.code], [false, 'RISK_CONTROL']);
    assert.equal(r.json().exists.length, 3);
    assert.match(r.err, /^\[BATCH_LISTINGS\] /m);
    assert.doesNotMatch(r.err, /batch done/);
    assert.equal(listReads(r), 7, 'the baseline (6) and the one read that was walled: it was not asked again');
});

test('a lost login met by the FINAL read of the listings: exit 77, the standard line, the check not made', async () => {
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE], freshOverallBatch(), {
        override: (req, s) => (req.url.pathname === P.list && s.createCalls >= 3 && s.pauseCalls >= 3 ? LOGIN_LOST : undefined),
    });
    assert.equal(r.code, 77, r.err);
    assert.equal(r.json().stop.kind, 'login');
    assert.equal(r.json().listingCheck.made, false);
    assert.doesNotMatch(r.err, /batch done/);
});

test('a stumble (HTTP 515) and then a WALL, or a lost login, on the second ask of the same read: it stops at once — exactly two asks, no third, no create repeated', async () => {
    for (const [answer, code] of [[(req) => rawStatus(req, 429), 76], [() => LOGIN_LOST, 77]]) {
        let n = 0;
        const r = await go([...overallCompactFlags(), '--execute', ...FAST], freshOverallBatch(), {
            override: (req) => {
                if (req.method === 'GET' && req.url.pathname === P.detail && req.url.searchParams.get('adid') === planIdOf(2)) {
                    n += 1;
                    if (n === 1) return rawStatus(req, 515, '');
                    if (n === 2) return answer(req);
                }
                return undefined;
            },
        });
        assert.equal(r.code, code, r.err);
        assert.equal(n, 2, 'exactly two asks');
        assert.deepEqual(r.waits, [2500]);
        assert.equal(createsOf(r).length, 2);
    }
});

test('a wall at the pause of target 2 with the created plans NOT listed yet would have cost 28 more requests over 87.5 s in the final read: it costs none', async () => {
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE], freshOverallBatch({ placement: 'none', pauseModes: ['ok', 'wall'] }));
    assert.equal(r.code, 76, r.err);
    assert.deepEqual(afterLastWrite(r), []);
    assert.deepEqual(r.waits, [], 'nothing was waited for after the wall');
});

test('another login than the one expected (79), met by target 2 before it sends anything: exit 79 and the batch\'s own final read of the listings is not made either', async () => {
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE, '--expect-shop-id', SHOP, '--expect-aavid', AAVID], freshOverallBatch(), {
        override: (req, state) => { if (state.createCalls >= 1) state.shop = OTHER_SHOP; return undefined; },
    });
    assert.equal(r.code, 79, r.err);
    assert.equal(listReads(r), 6, 'the baseline only: no read of the listings after the identity mismatch');
    assert.equal(Object.hasOwn(r.json(), 'listingCheck'), false);
    assert.equal(r.json().stop, undefined, '79 is not a wall or a lost login: no `stop`, the code is the batch\'s');
    assert.equal(createsOf(r).length, 1);
});

test('a wall met by the BASELINE read of the listings (before anything is sent): exit 76 at once with the standard line, nothing was written, the read was not asked again', async () => {
    const r = await go([...overallCompactFlags(), ...PAUSE, ...FAST, ...ONCE], freshOverallBatch(), {
        override: (req) => (req.url.pathname === P.list || req.url.pathname.endsWith('/list-summary') ? rawStatus(req, 429) : undefined),
    });
    assert.equal(r.code, 76, r.err);
    assert.match(r.err, /^\[RISK_CONTROL\] 乘方 推商品 › 商品自选 › 控成本投放 list-summary: rate-limit — HTTP 429 Too Many Requests$/m);
    assert.match(r.err, /^hint: Stop sending requests to this platform and do not retry\./m);
    assert.equal(createsOf(r).length, 0);
    assert.equal(r.factory.sent.filter((s) => s.path.endsWith('/list-summary') || s.path === P.list).length, 1, 'one request for the listings: the wall, not asked again');
    assert.deepEqual(r.waits, []);
});
