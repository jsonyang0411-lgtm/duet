// Shared by the differential test of `--pause-after-create` (not a test file: no ".test." in the name): the scenarios in which the three 千川 plan-create commands are run WITHOUT the
// option against their fake platforms, and the digest of everything each run did — the exit code, stdout, stderr and every request that left (method, URL with its query, headers, body).
//
// The digests in test/qianchuan-pause-baseline.fixture.json were recorded from the commands as they were at main 0a6d2bc, BEFORE the option existed — except the `product/*` entries that reach the product
// picker, which were recorded again when its check was added and once more when its evidence sentence was corrected, and the `live/*` entries, recorded again when the 推直播间 command added the
// page's two suggestion reads (see the header of qianchuan-pause-after-create-baseline.test.mjs). The test that compares them
// (qianchuan-pause-after-create-baseline.test.mjs) is the proof that adding the option left a run without it byte-identical: same requests, same result, same stderr.
//
// To see WHAT differs when a digest does not match, record again from the old code: check out 0a6d2bc into a scratch tree, copy this file there and run
//   node --import ./test/hermetic.mjs test/qianchuan-pause-baseline-scenarios.mjs
// in each tree (it prints one JSON object: the scenario ids are the keys, each with the exit code, the overall verdict, the request count and the three digests) and compare the two printouts.
// After a LEGITIMATE change of the create commands' output, the fixture is re-recorded with the same command (see the test's header).
//
// What makes a run reproducible: the clock (Date.now: the request signature's qc-date, the plan names of the live and the shop command) and Math.random (the signature's qc-key) are
// fixed for the length of a scenario; everything else on the fake platforms is made up and deterministic. Every id, name and number here is made up.
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import * as planCreateProduct from '../src/commands/qianchuan/plan-create-uni-product.mjs';
import * as planCreateLive from '../src/commands/qianchuan/plan-create-uni-live.mjs';
import * as planCreateShop from '../src/commands/qianchuan/plan-create-shop.mjs';
import * as product from './qianchuan-create-helpers.mjs';
import * as shop from './qianchuan-create-shop-helpers.mjs';

/** The made-up instant every scenario runs at (ms): 2026-10-09 02:00:00 UTC, i.e. 10:00:00 in Beijing. */
export const FIXED_NOW = Date.UTC(2026, 9, 9, 2, 0, 0);

// SHA-256 as base64url (43 characters): a long run of decimal digits, which a leak scan of the repository would flag, is practically impossible in it (it is common in hex)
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

const productFlags = () => product.flags();
const liveFlags = () => ['--aweme', product.AWEME, '--budget', '300.5', '--roi', '2.5', '--qcpx', 'off'];
const shopFlags = () => shop.flags();

const productGo = product.makeGo(planCreateProduct, 'plan-create-uni-product');
const liveGo = product.makeGo(planCreateLive, 'plan-create-uni-live');
const shopGo = shop.makeGo(planCreateShop, 'plan-create-shop');

/**
 * The scenarios: id -> { command, argv, run(extraArgv) }. Each run() makes a fresh fake platform and goes through the real dispatch; `extraArgv` is for the one test that shows the digests
 * would notice an option (it is never used for the fixture). They cover the preview, a verified create, a refusal, a lost answer, an answer without an id (the lookup by name), a wall,
 * a read-back that does not agree, a request that never left, a blocked target, the identity check and a usage error.
 */
export const SCENARIOS = {};
const add = (id, command, argv, go, state) => { SCENARIOS[id] = { command, argv, run: (extra = []) => go([...argv, ...extra], state()) }; };
const EXPECT = (s) => ['--expect-shop-id', s.SHOP, '--expect-aavid', s.AAVID];

// ok; refused; the answer lost; an answer without an id (the lookup by name); a wall; a read-back that disagrees; a request that never left
for (const mode of ['ok', 'refuse', 'lost', 'noid', 'wall', 'ignored', 'notsent']) {
    add(`product/${mode}`, 'plan-create-uni-product', [...productFlags(), '--execute'], productGo, () => product.fresh({ write: mode }));
    add(`live/${mode}`, 'plan-create-uni-live', [...liveFlags(), '--execute'], liveGo, () => product.fresh({ write: mode }));
    add(`shop/${mode}`, 'plan-create-shop', [...shopFlags(), '--execute'], shopGo, () => shop.fresh({ write: mode }));
}
add('product/preview', 'plan-create-uni-product', productFlags(), productGo, () => product.fresh());
add('live/preview', 'plan-create-uni-live', liveFlags(), liveGo, () => product.fresh());
add('shop/preview', 'plan-create-shop', shopFlags(), shopGo, () => shop.fresh());
add('product/nobid-ok', 'plan-create-uni-product', [...product.nobidFlags(), '--execute'], productGo, () => product.fresh({ write: 'ok', whitelist: product.NOBID_WHITELIST }));
add('product/blocked-preview', 'plan-create-uni-product', productFlags(), productGo, () => product.fresh({ takenNames: new Set([product.NAME]) }));
add('product/blocked-execute', 'plan-create-uni-product', [...productFlags(), '--execute'], productGo, () => product.fresh({ takenNames: new Set([product.NAME]) }));
add('live/blocked-execute', 'plan-create-uni-live', [...liveFlags(), '--execute'], liveGo, () => product.fresh({ awemesLive: [] }));
add('shop/blocked-execute', 'plan-create-shop', [...shopFlags(), '--execute'], shopGo, () => shop.fresh({ accountType: 2 }));
add('product/identity-ok', 'plan-create-uni-product', [...productFlags(), '--execute', ...EXPECT(product)], productGo, () => product.fresh());
add('product/identity-mismatch', 'plan-create-uni-product', [...productFlags(), '--execute', ...EXPECT(product)], productGo, () => product.fresh({ shop: product.OTHER_SHOP }));
add('product/usage-error', 'plan-create-uni-product', [...productFlags(), '--execute', '--bid', 'sideways'], productGo, () => product.fresh());
add('live/identity-ok', 'plan-create-uni-live', [...liveFlags(), '--execute', ...EXPECT(product)], liveGo, () => product.fresh());
add('shop/identity-ok', 'plan-create-shop', [...shopFlags(), '--execute', ...EXPECT(shop)], shopGo, () => shop.fresh());

/** The digest record of one scenario run: the readable parts and the digests of the exact bytes. */
function digestOf(r) {
    let overall = null;
    try { overall = JSON.parse(r.out).overall ?? null; } catch { /* a usage error prints no result */ }
    const sent = r.factory.sent.map((s) => ({ method: s.method, url: s.url, headers: s.headers, body: s.body }));
    return { code: r.code, overall, requests: sent.length, out: sha(r.out), err: sha(r.err), sent: sha(JSON.stringify(sent)) };
}

/** Runs every scenario (or the ones named) and returns { id: digest }; `extraArgv` is added to every command line (the fixture is recorded without any). */
export async function recordAll(only = null, extraArgv = []) {
    const out = {};
    for (const [id, scenario] of Object.entries(SCENARIOS)) {
        if (only !== null && !only.includes(id)) continue;
        out[id] = await reproducibly(async () => digestOf(await scenario.run(extraArgv)));
    }
    return out;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const recorded = await recordAll();
    process.stdout.write(`${JSON.stringify(recorded, null, 2)}\n`);
}
