// Shared by the differential test of the `--scene` work on `qianchuan plan-create-batch` (not a test file: no ".test." in the name): the scenarios in which the batch is run WITHOUT `--scene` (and, in the
// test, with `--scene uni`) against the fake 千川 platform of test/qianchuan-create-batch-helpers.mjs, and the digests of what each run sent and said.
//
// The digests in test/qianchuan-create-batch-differential.fixture.json were recorded from the batch as it was at main 981b019, BEFORE `--scene overall` existed (the source tree of that commit, this
// directory's harness and helpers: only `src/` differs). The test that compares them (qianchuan-create-batch-differential.test.mjs) is the proof that the uni batch is what it was: every request that
// left (method, URL with its query, headers, body, order), the result printed on stdout, the words on stderr, the exit code, the transports made and closed, the waits the run asked for and — for the
// interrupt scenarios — the lines an interrupt prints are byte-identical, in every scenario: a preview, a run, a run with the pause, a plan file, both forms, a 放量 target, the quota, every way a
// create and a pause can end, every stop, the identity check, an interrupt, a usage error. The help text is NOT a run (it grew a paragraph on purpose) and is not in the set.
//
// To record again (after a change that legitimately alters the uni batch): export the source to compare with into a scratch tree (`git archive <commit> | tar -x -C <dir>`), copy this file into its test/,
// and run
//   node --import ./test/hermetic.mjs test/qianchuan-create-batch-differential.mjs > test/qianchuan-create-batch-differential.fixture.json
// What makes a run reproducible: the clock (Date.now: the request signature's qc-date, the day the name lookup asks for, every date the flags are made from) and Math.random (the signature's qc-key) are
// fixed for the length of a scenario, the waits are recorded and never waited, the temporary directory a scenario writes its files into is named `<dir>` in what is digested, and the stack frames of an
// [INTERNAL] line (paths and line numbers of the source) are not digested; everything else on the fake platform is made up and deterministic. Every id, name and number here is made up.
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import * as batch from '../src/commands/qianchuan/plan-create-batch.mjs';
import { interruptRegistry, runInterruptHooks } from '../src/interrupt.mjs';
import {
    AAVID, AWEME, OTHER_AAVID, OTHER_SHOP, P, PRODUCTS, SHOP, checkAnswer, compactFlags, dayFromNow, diagnosisAnswer, fileTarget, freshBatch, holdNth, makeGoBatch, planFile, product, raw, scratch, tabMovesTo,
} from './qianchuan-create-batch-helpers.mjs';
import { copyOf, tamperWith, tamperedBatch } from './qianchuan-create-batch-tamper.mjs';

/** The made-up instant every scenario runs at (ms): 2026-10-09 02:00:00 UTC, i.e. 10:00:00 in Beijing. */
export const FIXED_NOW = Date.UTC(2026, 9, 9, 2, 0, 0);

// SHA-256 as base64url (43 characters): a long run of decimal digits, which a leak scan of the repository would flag, is practically impossible in it
const sha = (text) => crypto.createHash('sha256').update(text).digest('base64url');

/** Runs `fn` with Date.now and Math.random fixed (a counter-driven draw), and puts them back. */
async function reproducibly(fn) {
    const realNow = Date.now;
    const realRandom = Math.random;
    let n = 0;
    Date.now = () => FIXED_NOW;
    Math.random = () => { n += 1; return ((n * 0.6180339887498949) % 1) || 0.5; };
    try {
        return await fn();
    } finally {
        Date.now = realNow;
        Math.random = realRandom;
    }
}

const go = makeGoBatch(batch);
const RUN = ['--execute'];
const PAUSE = ['--execute', '--pause-after-create'];
const FAST = ['--wait-between', '0'];
const NOBID = { whitelist: { hitProductNobidAllowList: true, uni_material_unlimited: false, hitLiveNobidAllowList: false } };
const EXPECT = ['--expect-shop-id', SHOP, '--expect-aavid', AAVID];
const HOLDER = '1000000000000000401';
const held = (id) => ({ picker: { [id]: { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: HOLDER } } } });
const loginWords = { status_code: 40101, message: '登录信息已失效，请重新登录' };
const wallAnswer = (url) => raw({ sent: true, status: 429, responseURL: url.href, contentType: 'application/json', text: '{}', headerNames: ['content-type'] });

/** Every way the fake platform can answer the create (qianchuan-create-batch-helpers.mjs `create`), each at the SECOND target. */
export const CREATE_MODES = ['refuse', 'refuse-applied', 'noid', 'noid-lost', 'lost', 'lost-nothing', 'empty', 'ignored', 'wall', 'login'];
/** Every way the fake platform can answer the pause that follows the create (qianchuan-pause-helpers.mjs `withPause`), each at the SECOND target. */
export const PAUSE_MODES = ['refuse', 'flag', 'lost', 'lost-nothing', 'ignored', 'empty', 'noresults', 'stranger', 'bignum', 'async', 'notsent', 'noswitch', 'wall', 'login', 'lag'];

/** The scenarios: id -> async ({ run, dir }) => a run, or { r, lines } for the interrupt scenarios. `run(argv, state, options)` is the batch through the real dispatch, with the scenario's extra flags appended. */
export const SCENARIOS = {};
const add = (id, body) => { SCENARIOS[id] = body; };
const addRun = (id, argv, state = () => freshBatch(), options) => add(id, ({ run }) => run(typeof argv === 'function' ? argv() : argv, state(), options));

// ---- the preview ------------------------------------------------------------------------------------------------------------------------
addRun('preview/three', () => compactFlags());
addRun('preview/pause', () => [...compactFlags(), '--pause-after-create']);
addRun('preview/one', () => compactFlags({ '--products-each': PRODUCTS[0] }));
addRun('preview/twenty', () => compactFlags({ '--products-each': PRODUCTS.slice(0, 20).join(',') }));
addRun('preview/nobid', () => compactFlags({ '--bid': 'nobid', '--roi': null, '--budget': '40' }), () => freshBatch(NOBID));
addRun('preview/nobid-not-allowed', () => compactFlags({ '--bid': 'nobid', '--roi': null, '--budget': '40' }));
addRun('preview/no-future-start', () => compactFlags({ '--start': null, '--end': null }));
addRun('preview/no-future-start-pause', () => [...compactFlags({ '--start': null, '--end': null }), '--pause-after-create']);
addRun('preview/start-in-the-past', () => compactFlags({ '--start': dayFromNow(-1), '--end': dayFromNow(5) }));
addRun('preview/aigc-off', () => compactFlags({ '--aigc': 'off' }));
addRun('preview/qcpx-on', () => compactFlags({ '--qcpx': 'on' }));
addRun('preview/name-template-product', () => compactFlags({ '--name-template': '批量{n}-{productId}' }));
addRun('preview/execute-false', () => [...compactFlags(), '--execute=false', '--pause-after-create']);
addRun('preview/wait-between-ignored', () => [...compactFlags(), '--wait-between', '9']);
addRun('preview/aavid', () => [...compactFlags(), '--aavid', AAVID]);
addRun('preview/aavid-other', () => [...compactFlags(), '--aavid', '5550001']);
addRun('preview/identity', () => [...compactFlags(), ...EXPECT]);
addRun('preview/identity-other', () => [...compactFlags(), '--expect-shop-id', '9100000000000099', '--expect-aavid', AAVID]);
addRun('preview/tab-moves', () => compactFlags(), () => freshBatch(), { onTransport: tabMovesTo(OTHER_AAVID, 2) });
addRun('preview/several-tabs', () => compactFlags(), () => freshBatch(), { onTransport: (t) => { t.tabInfo = { candidates: 2, accounts: 2 }; } });
addRun('preview/tab-aavid-not-digits', () => compactFlags(), () => freshBatch(), { onTransport: tabMovesTo('abc', 1) });
add('preview/file-three', ({ run, dir }) => run(['--agreement', planFile({ targets: [fileTarget(1, { note: 'the first' }), fileTarget(2), fileTarget(3, { products: [PRODUCTS[2], PRODUCTS[3]], budget: '350.5' })] }, dir)], freshBatch()));
add('preview/file-array', ({ run, dir }) => run(['--agreement', planFile([fileTarget(1), fileTarget(2)], dir)], freshBatch()));
add('preview/file-nobid', ({ run, dir }) => {
    const nobid = fileTarget(2, { bid: 'nobid', budget: '500' });
    delete nobid.roi;
    return run(['--agreement', planFile({ targets: [fileTarget(1), nobid] }, dir)], freshBatch(NOBID));
});
add('preview/both-forms', ({ run, dir }) => run(['--agreement', planFile({ targets: [fileTarget(1), fileTarget(2)] }, dir), ...compactFlags({ '--products-each': PRODUCTS.slice(2, 5).join(',') })], freshBatch()));

// ---- what the page's rules and the platform block or break in the preview -------------------------------------------------------------------
addRun('preview/blocked/name-taken', () => compactFlags(), () => freshBatch({ takenNames: new Set(['DY批量2']) }));
addRun('preview/blocked/danger-word', () => compactFlags(), () => freshBatch({ dangerWords: ['危险词'] }));
addRun('preview/blocked/undeliverable', () => compactFlags(), () => freshBatch({ products: { ...freshBatch().products, [PRODUCTS[1]]: product.product(PRODUCTS[1], { desc: { 3: '暂不支持' } }) } }));
addRun('preview/blocked/missing-product', () => compactFlags(), () => freshBatch({ products: Object.fromEntries(Object.entries(freshBatch().products).filter(([id]) => id !== PRODUCTS[2])) }));
addRun('preview/blocked/no-aweme', () => compactFlags(), () => freshBatch({ awemes: [] }));
addRun('preview/blocked/shop-forbid', () => compactFlags(), () => freshBatch({ shopLimitStatus: { shopLimitStatus: 2, reason: '店铺体验分低于60分' } }));
addRun('preview/blocked/shop-forbid-digits', () => compactFlags(), () => freshBatch({ shopLimitStatus: { shopLimitStatus: 2, reason: `店铺${SHOP}体验分低于60分 账户${AAVID}` } }));
addRun('preview/blocked/picker-held', () => compactFlags(), () => freshBatch(held(PRODUCTS[1])));
addRun('preview/blocked/risk-reject', () => compactFlags(), () => freshBatch({ riskDecision: { decision: { reject: true, rejectShowMsg: '风控拒绝' } } }));
addRun('preview/blocked/roi-cap', () => compactFlags({ '--roi': '7.6' }), () => freshBatch({ roiOutput: { ecpRoi2Goal: 2.2, roi2UpperBound: 7.5, whiteListMap: { dualCommissionCreationDeliveryLogic: true } } }));
add('preview/error-one-target', ({ run }) => run(compactFlags(), freshBatch(), { override: ({ method, url, body }) => (
    method === 'POST' && url.pathname === P.productDetail && body.productIds.includes(PRODUCTS[1]) ? { status_code: 0, message: 'success', data: { productInfos: 'broken' } } : undefined) }));
add('preview/wall-at-target-2', ({ run }) => run(compactFlags(), freshBatch(), { override: ({ method, url, body }) => (
    method === 'POST' && url.pathname === P.productDetail && body.productIds.includes(PRODUCTS[1]) ? wallAnswer(url) : undefined) }));
add('preview/login-at-target-1', ({ run }) => run(compactFlags(), freshBatch(), { override: ({ url }) => (url.pathname === P.shopLimitStatus ? loginWords : undefined) }));

// ---- the quota ---------------------------------------------------------------------------------------------------------------------------
addRun('quota/fits', () => compactFlags(), () => freshBatch({ quotaAnswers: { diagnosis: diagnosisAnswer(), check: checkAnswer({ totalQuota: '50', usedQuota: '48' }) } }));
addRun('quota/exceeds-preview', () => compactFlags(), () => freshBatch({ quotaAnswers: { diagnosis: diagnosisAnswer(), check: checkAnswer({ totalQuota: '50', usedQuota: '49' }) } }));
addRun('quota/exceeds-run', () => [...compactFlags(), ...RUN], () => freshBatch({ quotaAnswers: { diagnosis: diagnosisAnswer(), check: checkAnswer({ totalQuota: '50', usedQuota: '49' }) } }));
addRun('quota/disagree', () => [...compactFlags(), ...RUN, ...FAST], () => freshBatch({ quotaAnswers: { diagnosis: diagnosisAnswer({ maxQuotaCount: '40' }), check: checkAnswer({ totalQuota: '50', usedQuota: '49' }) } }));
addRun('quota/total-zero', () => [...compactFlags(), ...RUN, ...FAST], () => freshBatch({ quotaAnswers: { diagnosis: diagnosisAnswer({ maxQuotaCount: '0' }), check: checkAnswer({ totalQuota: '0', usedQuota: '0' }) } }));
add('quota/read-fails', ({ run }) => run([...compactFlags(), ...RUN, ...FAST], freshBatch(), { override: ({ url }) => (url.pathname.endsWith('/adv_quota_data') ? { status_code: 50001, message: '服务异常' } : undefined) }));
add('quota/read-wall', ({ run }) => run([...compactFlags(), ...RUN], freshBatch(), { override: ({ url }) => (url.pathname.endsWith('/check-adv-quota-data') ? wallAnswer(url) : undefined) }));
add('quota/read-login', ({ run }) => run([...compactFlags(), ...RUN], freshBatch(), { override: ({ url }) => (url.pathname.endsWith('/adv_quota_data') ? loginWords : undefined) }));

// ---- the run -----------------------------------------------------------------------------------------------------------------------------
addRun('run/three', () => [...compactFlags(), ...RUN]);
addRun('run/three-pause', () => [...compactFlags(), ...PAUSE]);
addRun('run/one', () => [...compactFlags({ '--products-each': PRODUCTS[0] }), ...RUN]);
addRun('run/one-pause', () => [...compactFlags({ '--products-each': PRODUCTS[0] }), ...PAUSE]);
addRun('run/wait-0', () => [...compactFlags(), ...RUN, ...FAST]);
addRun('run/wait-long', () => [...compactFlags(), ...RUN, '--wait-between', '7.5']);
addRun('run/wait-max', () => [...compactFlags(), ...RUN, '--wait-between=60']);
addRun('run/nobid', () => [...compactFlags({ '--bid': 'nobid', '--roi': null, '--budget': '40' }), ...RUN, ...FAST], () => freshBatch(NOBID));
addRun('run/no-future-start', () => [...compactFlags({ '--start': null, '--end': null }), ...RUN, ...FAST]);
addRun('run/no-future-start-pause', () => [...compactFlags({ '--start': null, '--end': null }), ...PAUSE, ...FAST]);
addRun('run/aigc-off', () => [...compactFlags({ '--aigc': 'off' }), ...RUN, ...FAST]);
addRun('run/dates', () => [...compactFlags({ '--start': '2030-03-05', '--end': '2030-03-06' }), ...RUN, ...FAST]);
addRun('run/twenty', () => [...compactFlags({ '--products-each': PRODUCTS.slice(0, 20).join(',') }), ...RUN, ...FAST]);
addRun('run/identity', () => [...compactFlags(), ...RUN, ...EXPECT]);
addRun('run/identity-pause', () => [...compactFlags(), ...PAUSE, ...EXPECT]);
addRun('run/identity-other', () => [...compactFlags(), ...RUN, '--expect-shop-id', '9100000000000099', '--expect-aavid', AAVID]);
addRun('run/aavid', () => [...compactFlags(), ...RUN, ...FAST, '--aavid', AAVID]);
addRun('run/aavid-other', () => [...compactFlags(), ...RUN, ...FAST, '--aavid', OTHER_AAVID]);
for (const first of [2, 5, 7]) addRun(`run/tab-moves-${first}`, () => [...compactFlags(), ...RUN, ...FAST], () => freshBatch(), { onTransport: tabMovesTo(OTHER_AAVID, first) });
addRun('run/tab-moves-pause', () => [...compactFlags(), ...PAUSE, ...FAST], () => freshBatch(), { onTransport: tabMovesTo(OTHER_AAVID, 6) });
addRun('run/identity-tab-moves', () => [...compactFlags(), ...RUN, ...FAST, ...EXPECT], () => freshBatch(), { onTransport: tabMovesTo(OTHER_AAVID, 3) });
addRun('run/several-tabs', () => [...compactFlags(), ...RUN], () => freshBatch(), { onTransport: (t) => { t.tabInfo = { candidates: 2, accounts: 2 }; } });
addRun('run/several-tabs-aavid', () => [...compactFlags(), ...RUN, ...FAST, '--aavid', AAVID], () => freshBatch(), { onTransport: (t) => { t.tabInfo = { candidates: 2, accounts: 2 }; } });
addRun('run/pause-lag', () => [...compactFlags(), ...PAUSE], () => freshBatch({ pauseModes: ['lag', 'ok', 'ok'] }));
add('run/file-three', ({ run, dir }) => {
    const nobid = fileTarget(2, { bid: 'nobid', budget: '500' });
    delete nobid.roi;
    return run(['--agreement', planFile({ targets: [fileTarget(1, { note: 'the first' }), nobid, fileTarget(3, { products: [PRODUCTS[2], PRODUCTS[3]], budget: '350.5' })] }, dir), ...RUN], freshBatch(NOBID));
});
add('run/file-pause', ({ run, dir }) => run(['--agreement', planFile({ targets: [fileTarget(1), fileTarget(2)] }, dir), ...PAUSE, ...FAST], freshBatch()));
add('run/both-forms', ({ run, dir }) => run(['--agreement', planFile({ targets: [fileTarget(1), fileTarget(2)] }, dir), ...compactFlags({ '--products-each': PRODUCTS.slice(2, 5).join(',') }), ...RUN], freshBatch()));
add('run/big-ids', ({ run, dir }) => run(['--agreement', planFile({ targets: [fileTarget(1)] }, dir), ...RUN], freshBatch()));
add('run/out', async ({ run, dir }) => {
    const out = path.join(dir, 'batch.json');
    const r = await run([...compactFlags(), ...RUN, ...FAST, '--out', out], freshBatch());
    return { r, file: fs.readFileSync(out, 'utf8') };
});
add('run/out-twice', async ({ run, dir }) => {
    const out = path.join(dir, 'batch.json');
    await run([...compactFlags(), ...RUN, ...FAST, '--out', out], freshBatch());
    return run([...compactFlags(), ...RUN, ...FAST, '--out', out], freshBatch());
});
add('run/twice', async ({ run }) => {
    const state = freshBatch();
    await run([...compactFlags(), ...RUN, ...FAST], state);
    return run([...compactFlags(), ...RUN, ...FAST], state);
});

// ---- a run that is refused before it sends anything ---------------------------------------------------------------------------------------
addRun('refused/name-taken', () => [...compactFlags(), ...PAUSE], () => freshBatch({ takenNames: new Set(['DY批量3']) }));
addRun('refused/name-taken-first', () => [...compactFlags(), ...RUN], () => freshBatch({ takenNames: new Set(['DY批量1']) }));
addRun('refused/picker-held', () => [...compactFlags(), ...RUN], () => freshBatch(held(PRODUCTS[1])));
addRun('refused/shop-forbid-digits', () => [...compactFlags(), ...RUN], () => freshBatch({ shopLimitStatus: { shopLimitStatus: 2, reason: `店铺${SHOP}体验分低于60分 账户${AAVID}` } }));
add('refused/error-in-preview', ({ run }) => run([...compactFlags(), ...RUN], freshBatch(), { override: ({ method, url, body }) => (
    method === 'POST' && url.pathname === P.productDetail && body.productIds.includes(PRODUCTS[0]) ? { status_code: 0, message: 'success', data: { productInfos: 'broken' } } : undefined) }));

// ---- every way a create can end, at the second target ------------------------------------------------------------------------------------
for (const mode of CREATE_MODES) {
    addRun(`stop/create/${mode}`, () => [...compactFlags(), ...RUN], () => freshBatch({ createModes: ['ok', mode] }));
    addRun(`stop/create-pause/${mode}`, () => [...compactFlags(), ...PAUSE], () => freshBatch({ createModes: ['ok', mode] }));
}
addRun('stop/create/first-refused', () => [...compactFlags(), ...RUN], () => freshBatch({ createModes: ['refuse'] }));
addRun('stop/create/last-refused', () => [...compactFlags(), ...RUN], () => freshBatch({ createModes: ['ok', 'ok', 'refuse'] }));
addRun('stop/create/digits-in-refusal', () => [...compactFlags(), ...RUN], () => freshBatch(), { override: ({ method, url }) => (method === 'POST' && url.pathname === P.create ? { status_code: 40001, message: `账户${AAVID}余额不足` } : undefined) });
// ---- every way a pause can end, at the second target -------------------------------------------------------------------------------------
for (const mode of PAUSE_MODES) addRun(`stop/pause/${mode}`, () => [...compactFlags(), ...PAUSE], () => freshBatch({ pauseModes: ['ok', mode] }));

// ---- the other ways a batch stops ---------------------------------------------------------------------------------------------------------
add('stop/read-shape-at-2', ({ run }) => {
    let n = 0;
    return run([...compactFlags(), ...RUN], freshBatch(), { override: ({ method, url, body }) => {
        if (method === 'POST' && url.pathname === P.productDetail && body.productIds.includes(PRODUCTS[1])) { n += 1; if (n === 2) return { status_code: 0, message: 'success', data: { productInfos: 'broken' } }; }
        return undefined;
    } });
});
add('stop/read-wall-at-2', ({ run }) => {
    let n = 0;
    return run([...compactFlags(), ...RUN], freshBatch(), { override: ({ method, url, body }) => {
        if (method === 'POST' && url.pathname === P.productDetail && body.productIds.includes(PRODUCTS[1])) { n += 1; if (n === 2) return wallAnswer(url); }
        return undefined;
    } });
});
add('stop/digits-in-read-error', ({ run }) => {
    let n = 0;
    return run([...compactFlags(), ...RUN], freshBatch(), { override: ({ method, url, body }) => {
        if (method === 'POST' && url.pathname === P.nameExists && body.name === 'DY批量2') { n += 1; if (n === 2) return { status_code: 50001, message: `服务异常 ${AAVID} ${SHOP}` }; }
        return undefined;
    } });
});
add('stop/plain-error', ({ run }) => {
    let n = 0;
    return run([...compactFlags(), ...RUN], freshBatch(), { override: ({ method, url, body }) => {
        if (method === 'POST' && url.pathname === P.nameExists && body.name === 'DY批量2') { n += 1; if (n === 2) throw new TypeError('boom'); }
        return undefined;
    } });
});
addRun('stop/close-throws-after-write', () => [...compactFlags(), ...RUN], () => freshBatch(), { onTransport: (t, n) => {
    if (n === 6) {
        const close = t.close;
        t.close = () => { close(); throw new Error('the transport would not close'); };
    }
} });
add('stop/identity-changes-between-targets', ({ run }) => run([...compactFlags(), ...PAUSE, ...EXPECT], freshBatch(), { override: (req, state) => { if (state.createCalls >= 1) state.shop = OTHER_SHOP; return undefined; } }));
add('stop/name-taken-meanwhile', ({ run }) => run([...compactFlags(), ...RUN], freshBatch(), { override: (req, state) => { if (state.createCalls >= 1) state.takenNames.add('DY批量3'); return undefined; } }));
add('stop/shop-limit-at-turn', ({ run }) => {
    let reads = 0;
    return run([...compactFlags(), ...RUN], freshBatch(), { override: ({ method, url }) => {
        if (method === 'GET' && url.pathname === P.shopLimitStatus) { reads += 1; if (reads === 7) return { status_code: 0, message: 'success', data: { shopLimitStatus: 2, reason: '店铺体验分低于60分' } }; }
        return undefined;
    } });
});
add('stop/shop-limit-at-turn-digits', ({ run }) => {
    let reads = 0;
    return run([...compactFlags(), ...RUN], freshBatch(), { override: ({ method, url }) => {
        if (method === 'GET' && url.pathname === P.shopLimitStatus) { reads += 1; if (reads === 7) return { status_code: 0, message: 'success', data: { shopLimitStatus: 2, reason: `店铺${SHOP}体验分低于60分 账户${AAVID}` } }; }
        return undefined;
    } });
});
add('stop/roi-cap-at-turn', ({ run }) => {
    let asks = 0;
    return run([...compactFlags(), ...RUN], freshBatch(), { override: ({ method, url }) => {
        if (method === 'POST' && url.pathname === P.roiSuggestion) {
            asks += 1;
            if (asks === 7) return { status_code: 0, message: 'success', data: { getSuggestedRoiGoalOutputs: [{ ecpRoi2Goal: 2.2, roi2UpperBound: 2, whiteListMap: { dualCommissionCreationDeliveryLogic: true } }] } };
        }
        return undefined;
    } });
});
add('stop/picker-at-turn', ({ run }) => {
    let seen = 0;
    return run([...compactFlags(), ...RUN, ...FAST], freshBatch(), { override: ({ url }, state) => {
        if (url.pathname === P.listProducts && url.searchParams.get('keyword') === PRODUCTS[1]) {
            seen += 1;
            if (seen === 3) state.picker[PRODUCTS[1]] = { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: HOLDER } };
        }
        return undefined;
    } });
});

// ---- what the batch believes of what the single command says (the single command's result is altered on its way to the batch) ----------------
const tampered = await tamperedBatch();
const goTampered = makeGoBatch(tampered);
const inRun = (n, change) => {
    let runs = 0;
    return (done, opts) => {
        if (opts.execute !== true) return undefined;
        runs += 1;
        if (runs !== n) return undefined;
        const copy = copyOf(done);
        change(copy);
        return copy;
    };
};
const inPreview = (n, change) => {
    let previews = 0;
    return (done, opts) => {
        if (opts.execute === true) return undefined;
        previews += 1;
        if (previews !== n) return undefined;
        const copy = copyOf(done);
        change(copy);
        return copy;
    };
};
// (the function that alters is made anew for every run of a scenario: it counts the runs of the single command, and a count kept from an earlier run of the scenario would alter the wrong one)
const tamper = (id, makeAlter, argv) => add(`tamper/${id}`, ({ extra }) => tamperWith(makeAlter(), () => goTampered([...argv(), ...extra], freshBatch())));
tamper('last-pause-names-other-plan', () => inRun(3, (d) => { d.result.pauseAfterCreate.planId = '1000000000000000999'; }), () => [...compactFlags(), ...PAUSE, ...FAST]);
tamper('first-sent-as-described-false', () => inRun(1, (d) => { d.result.sentAsDescribed = false; }), () => [...compactFlags(), ...RUN, ...FAST]);
tamper('second-anomaly', () => inRun(2, (d) => { d.result.anomalies = ['the page may have sent the write twice']; }), () => [...compactFlags(), ...RUN, ...FAST]);
tamper('second-anomalies-not-a-list', () => inRun(2, (d) => { d.result.anomalies = 'x'; }), () => [...compactFlags(), ...RUN, ...FAST]);
tamper('second-overall-uncertain', () => inRun(2, (d) => { d.result.overall = 'UNCERTAIN'; }), () => [...compactFlags(), ...PAUSE, ...FAST]);
tamper('preview-exit-1', () => inPreview(2, (d) => { d.exitCode = 1; }), () => compactFlags());
tamper('preview-exit-76', () => inPreview(2, (d) => { d.exitCode = 76; d.result.stop = { kind: 'wall', requestSent: false, message: 'a wall' }; }), () => compactFlags());
tamper('preview-exit-79', () => inPreview(3, (d) => { d.exitCode = 79; }), () => [...compactFlags(), ...RUN]);
tamper('run-exit-77', () => inRun(2, (d) => { d.exitCode = 77; d.result.stop = { kind: 'login', requestSent: true, message: 'the login is gone' }; }), () => [...compactFlags(), ...RUN, ...FAST]);

// ---- an interrupt (the lines the hooks print) ----------------------------------------------------------------------------------------
/** What an interrupt would print right now: every registered hook is run, with a writer that collects. */
async function said() {
    const lines = [];
    await runInterruptHooks(300, (text) => { lines.push(text); });
    return lines;
}
const interrupted = (id, kind, nth, argv, state = () => freshBatch()) => add(id, async ({ run }) => {
    const s = state();
    const hold = holdNth(s, kind, nth);
    const running = run(argv(), s);
    await hold.arrivedWithin();
    const lines = await said();
    hold.release();
    return { r: await running, lines };
});
interrupted('interrupt/create2', 'create', 2, () => [...compactFlags(), ...RUN]);
interrupted('interrupt/create1', 'create', 1, () => [...compactFlags(), ...RUN]);
interrupted('interrupt/pause2', 'pause', 2, () => [...compactFlags(), ...PAUSE]);
interrupted('interrupt/create11-of-20', 'create', 11, () => [...compactFlags({ '--products-each': PRODUCTS.slice(0, 20).join(','), '--name-template': `DY${'名'.repeat(40)}{n}` }), ...RUN, ...FAST]);
add('interrupt/between', async ({ run }) => {
    const seen = [];
    const r = await run([...compactFlags(), ...RUN], freshBatch(), { onSleep: () => {
        const lines = [];
        for (const hook of interruptRegistry().hooks) hook({ write: (text) => { lines.push(text); } });
        seen.push(...lines);
    } });
    return { r, lines: seen };
});
add('interrupt/reading-target-2', async ({ run }) => {
    let lines = null;
    let reads = 0;
    const r = await run([...compactFlags(), ...RUN], freshBatch(), { override: async ({ method, url, body }) => {
        if (method === 'POST' && url.pathname === P.productDetail && body.productIds.includes(PRODUCTS[1])) { reads += 1; if (reads === 2) lines = await said(); }
        return undefined;
    } });
    return { r, lines };
});
add('interrupt/read-back-target-2', async ({ run }) => {
    let lines = null;
    const r = await run([...compactFlags(), ...RUN], freshBatch(), { override: async ({ method, url }, state) => {
        if (lines === null && method === 'GET' && url.pathname === P.detail && state.createCalls === 2) lines = await said();
        return undefined;
    } });
    return { r, lines };
});

// ---- usage errors (nothing may be made, read or sent) ---------------------------------------------------------------------------------------
const usage = (id, argv) => add(`usage/${id}`, ({ run, dir }) => run(typeof argv === 'function' ? argv(dir) : argv, freshBatch()));
usage('no-targets', []);
usage('not-json', (dir) => ['--agreement', planFile('{ not json', dir)]);
usage('duplicate-names', (dir) => ['--agreement', planFile({ targets: [fileTarget(1, { name: '同名' }), fileTarget(2, { name: '同名' })] }, dir)]);
usage('duplicate-names-trimmed', (dir) => ['--agreement', planFile({ targets: [fileTarget(1, { name: '同名' }), fileTarget(2, { name: '  同名  ' })] }, dir)]);
usage('product-in-two', (dir) => ['--agreement', planFile({ targets: [fileTarget(1, { products: [PRODUCTS[0], PRODUCTS[1]] }), fileTarget(2, { products: [PRODUCTS[1]] })] }, dir)]);
usage('unknown-target-key', (dir) => ['--agreement', planFile({ targets: [{ ...fileTarget(1), pairs: [`${PRODUCTS[0]}:${AWEME}`] }] }, dir)]);
usage('unknown-top-key', (dir) => ['--agreement', planFile({ targets: [fileTarget(1)], bogus: 1 }, dir)]);
usage('key-twice', (dir) => ['--agreement', planFile(`{"targets":[{"name":"a","name":"b","aweme":"1"}]}`, dir)]);
usage('empty-targets', (dir) => ['--agreement', planFile({ targets: [] }, dir)]);
usage('products-number', (dir) => ['--agreement', planFile({ targets: [fileTarget(1, { products: [1000000000000000011] })] }, dir)]);
usage('missing-file', (dir) => ['--agreement', path.join(dir, 'missing.json')]);
usage('directory', (dir) => ['--agreement', dir]);
usage('compact-flags-alone', ['--aweme', AWEME, '--budget', '300']);
usage('compact-flags-with-file', (dir) => ['--agreement', planFile({ targets: [fileTarget(1)] }, dir), '--aweme', AWEME]);
usage('bad-target-budget', () => compactFlags({ '--budget': '1' }));
usage('bad-target-roi', () => compactFlags({ '--roi': null }));
usage('bad-target-qcpx', () => compactFlags({ '--qcpx': 'maybe' }));
usage('bad-target-aweme', () => compactFlags({ '--aweme': null }));
usage('bad-target-bid', () => compactFlags({ '--bid': 'turbo' }));
usage('bad-target-aigc', () => compactFlags({ '--aigc': 'on' }));
usage('bad-target-nobid-roi', () => compactFlags({ '--bid': 'nobid' }));
usage('bad-target-start-only', () => compactFlags({ '--end': null }));
usage('too-many', () => compactFlags({ '--products-each': PRODUCTS.slice(0, 21).join(',') }));
usage('too-many-and-wrong', () => compactFlags({ '--products-each': PRODUCTS.slice(0, 21).join(','), '--budget': '1' }));
usage('bad-template', () => compactFlags({ '--name-template': '固定' }));
usage('no-template', () => compactFlags({ '--name-template': null }));
usage('bad-product-id', () => compactFlags({ '--products-each': `${PRODUCTS[0]},abc` }));
usage('same-product-twice', () => compactFlags({ '--products-each': `${PRODUCTS[0]},${PRODUCTS[0]}` }));
usage('wait-soon', () => [...compactFlags(), '--wait-between', 'soon']);
usage('wait-61', () => [...compactFlags(), '--wait-between', '61']);
usage('wait-negative', () => [...compactFlags(), '--wait-between=-1']);
usage('bad-aavid', () => [...compactFlags(), '--aavid', 'abc']);
usage('bad-pause-value', () => [...compactFlags(), '--pause-after-create=maybe']);
usage('unknown-product-option', () => [...compactFlags(), '--product', PRODUCTS[0]]);
usage('unknown-name-option', () => [...compactFlags(), '--name', 'x']);
usage('unknown-pair-option', () => [...compactFlags(), '--pair', `${PRODUCTS[0]}:${AWEME}`]);
usage('http', () => [...compactFlags(), '--transport', 'http']);
usage('out-exists', (dir) => [...compactFlags(), '--out', planFile('x', dir)]);
usage('out-is-plan-file', (dir) => { const f = planFile({ targets: [fileTarget(1)] }, dir); return ['--agreement', f, '--out', f]; });
usage('execute-value', () => [...compactFlags(), '--execute=maybe']);
usage('repeated-option', () => [...compactFlags(), '--budget', '400']);

// ---------------------------------------------------------------------------------------------------------------------------------------

/** The text with the scenario's directories named `<dir>` and the stack frames of an [INTERNAL] line left out. */
const plain = (text, dirs) => dirs.reduce((t, d) => t.split(d).join('<dir>'), text).split('\n').filter((l) => !/^\s+at /.test(l)).join('\n');

/** The digest of exact bytes: the method, the URL with its query, the headers and the body of each request, in order. */
export const bytesOf = (list) => sha(JSON.stringify(list.map((s) => ({ method: s.method, url: s.url, headers: s.headers, body: s.body }))));

/** The digest record of one scenario run: the readable parts and the digests of the exact bytes — of every request that left, of what the run printed on stdout and on stderr, of the file --out wrote and of the interrupt lines. */
export function digestOf(result, dirs) {
    const r = result.r ?? result;
    let overall = null;
    let statuses = null;
    try {
        const json = JSON.parse(r.out);
        overall = json.overall ?? null;
        statuses = Array.isArray(json.targets) ? json.targets.map((t) => t.status) : null;
    } catch { /* a usage error prints no result */ }
    const writes = r.factory.sent.filter((s) => s.method === 'POST' && (s.path === P.create || s.path === '/ad/api/pmc/v1/batch_update_operation'));
    return {
        code: r.code, overall, statuses, requests: r.factory.sent.length, writes: writes.length, made: r.factory.made, closed: r.factory.closed, waits: r.waits,
        requestsDigest: bytesOf(r.factory.sent), outDigest: sha(plain(r.out, dirs)), errDigest: sha(plain(r.err, dirs)),
        ...(result.file === undefined ? {} : { fileDigest: sha(plain(result.file, dirs)) }),
        ...(result.lines === undefined || result.lines === null ? {} : { interruptDigest: sha(plain(result.lines.join(''), dirs)), interruptLines: result.lines.length }),
    };
}

/** Runs every scenario (or the ones named) and returns { id: record }; `extra` is appended to the flags of every batch run; with `withRuns`, { id: { record, result } }. */
export async function recordAll(only = null, { withRuns = false, extra = [] } = {}) {
    const out = {};
    for (const [id, body] of Object.entries(SCENARIOS)) {
        if (only !== null && !only.includes(id)) continue;
        const dir = scratch();
        const result = await reproducibly(async () => body({ run: (argv, state, options) => go([...argv, ...extra], state, options), dir, extra }));
        // (a tamper scenario returns its own run: the scenario ran the batch itself)
        const record = digestOf(result, [dir]);
        out[id] = withRuns ? { record, result } : record;
    }
    return out;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const recorded = await recordAll();
    process.stdout.write(`${JSON.stringify(recorded, null, 2)}\n`);
}
