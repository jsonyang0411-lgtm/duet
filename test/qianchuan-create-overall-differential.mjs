// Shared by the differential test of the 商品乘方 CREATE work on the 全域 create (not a test file: no ".test." in the name): the scenarios in which `qianchuan plan-create-uni-product` is run
// against the fake 千川 platform of test/qianchuan-create-helpers.mjs (and, with --pause-after-create, of test/qianchuan-pause-helpers.mjs), and the digests of what each run sent and said,
// plus the body of the 全域 create (`buildUniProductBody`) for a grid of inputs.
//
// The digests in test/qianchuan-create-overall-differential.fixture.json were recorded from the commands as they were at main 2910403, BEFORE the 乘方 create work (the source tree of that
// commit, this directory's helpers: only `src/` differs). The test that compares them (qianchuan-create-overall-differential.test.mjs) is the proof that the 乘方 create changed nothing in the
// 全域 create: every request that left (method, URL with its query, headers, body, order), the result printed and the words on stderr are byte-identical, in every scenario — a preview, a verified
// run, each way the platform can answer the create, each block, the identity check, a usage error, a 放量 plan, the pause after the create — and so is the body for every input of the grid.
//
// To record again (after a change that legitimately alters the 全域 create): check out the source to compare with into a scratch tree, put this directory's `test/` over its `test/`, and run
//   node --import ./test/hermetic.mjs test/qianchuan-create-overall-differential.mjs > test/qianchuan-create-overall-differential.fixture.json
// What makes a run reproducible: the clock (Date.now: the request signature's qc-date, the day the name lookup asks for) and Math.random (the signature's qc-key) are fixed for the length of a scenario;
// everything else on the fake platform is made up and deterministic. Every id, name and number here is made up.
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import * as productCmd from '../src/commands/qianchuan/plan-create-uni-product.mjs';
import { buildUniProductBody } from '../src/commands/qianchuan/create-body.mjs';
import * as product from './qianchuan-create-helpers.mjs';
import { makeGoPause } from './qianchuan-pause-helpers.mjs';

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

const { AWEME, AWEME2, NAME, P1, P2, P3, SHOP, AAVID, OTHER_SHOP } = product;
const go = product.makeGo(productCmd, 'plan-create-uni-product');
const goPause = makeGoPause(productCmd, 'plan-create-uni-product');
const EXPECT = ['--expect-shop-id', SHOP, '--expect-aavid', AAVID];
const REAL = ['--execute'];

/** Every way the fake platform can answer the create (qianchuan-create-helpers.mjs `platform`). */
export const WRITE_MODES = [
    'ok', 'number', 'orderonly', 'noid', 'noid-lost', 'refuse', 'refuse-applied', 'lost', 'lost-nothing', 'empty', 'wall', 'login', 'ignored', 'ignored-budget', 'bignum', 'notsent', 'bigorder', 'bigorderonly',
];
/** Every way the fake platform can answer the pause that follows the create (qianchuan-pause-helpers.mjs `withPause`). */
export const PAUSE_MODES = ['ok', 'refuse', 'flag', 'lost', 'lost-nothing', 'wall', 'login', 'ignored', 'empty', 'noresults', 'stranger', 'bignum', 'async', 'notsent', 'noswitch', 'lag'];

/** The scenarios: id -> { run() }. Each run() makes a fresh fake platform and goes through the real dispatch. */
export const SCENARIOS = {};
const add = (id, run) => { SCENARIOS[id] = { run }; };
const addGo = (id, argv, state) => add(id, () => go(argv, state()));
const addPause = (id, argv, state) => add(id, () => goPause(argv, state()));
const flags = product.flags;

// ---- the plain create ------------------------------------------------------------------------------------------------------------------
addGo('custom/preview', flags(), () => product.fresh());
addGo('custom/run', [...flags(), ...REAL], () => product.fresh());
addGo('custom/run-identity', [...flags(), ...REAL, ...EXPECT], () => product.fresh());
addGo('custom/run-identity-other', [...flags(), ...REAL, ...EXPECT], () => product.fresh({ shop: OTHER_SHOP }));
addGo('custom/qcpx-on', [...flags({ '--qcpx': 'on' }), ...REAL], () => product.fresh());
addGo('custom/start-end', [...flags({ '--start': '2026-10-19', '--end': '2026-10-20' }), ...REAL], () => product.fresh());
addGo('custom/start-end-time', [...flags({ '--start': '2026-10-19 08:30', '--end': '2026-10-20 18:45' }), ...REAL], () => product.fresh());
addGo('custom/aigc-off', [...flags({ '--aigc': 'off' }), ...REAL], () => product.fresh());
addGo('custom/aigc-off-no-feature', [...flags({ '--aigc': 'off' }), ...REAL], () => product.fresh({ abParams: {} }));
addGo('custom/aigc-auto-cooperator', [...flags(), ...REAL], () => product.fresh({ awemes: [product.awemeRow({ authTypes: [3] })] }));
addGo('custom/material-unlimited', [...flags(), ...REAL], () => product.fresh({ whitelist: { hitProductNobidAllowList: false, uni_material_unlimited: true, hitLiveNobidAllowList: false } }));
addGo('custom/one-product', [...flags({ '--product': P1 }), ...REAL], () => product.fresh());
addGo('custom/one-product-preview', flags({ '--product': P2 }), () => product.fresh());
addGo('custom/second-aweme', [...flags({ '--aweme': AWEME2 }), ...REAL], () => product.fresh({ awemes: [product.awemeRow(), product.awemeRow({ userId: AWEME2 })] }));
addGo('custom/roi-cap-ok', [...flags({ '--roi': '7.5' }), ...REAL], () => product.fresh({ roiOutput: { ecpRoi2Goal: 2.2, roi2UpperBound: 7.5, whiteListMap: { dualCommissionCreationDeliveryLogic: true } } }));
addGo('custom/roi-cap-over', [...flags({ '--roi': '7.6' }), ...REAL], () => product.fresh({ roiOutput: { ecpRoi2Goal: 2.2, roi2UpperBound: 7.5, whiteListMap: { dualCommissionCreationDeliveryLogic: true } } }));
addGo('custom/roi-refused', [...flags(), ...REAL], () => product.fresh({ roiRefuse: true }));
for (const mode of WRITE_MODES) addGo(`custom/write/${mode}`, [...flags(), ...REAL], () => product.fresh({ write: mode }));

// ---- what the page's own rules block ----------------------------------------------------------------------------------------------------
addGo('block/name-taken', [...flags(), ...REAL], () => product.fresh({ takenNames: new Set([NAME]) }));
addGo('block/danger-word', [...flags(), ...REAL], () => product.fresh({ dangerWords: ['违禁词'] }));
addGo('block/missing-product', [...flags({ '--product': `${P1},1000000000000000077` }), ...REAL], () => product.fresh());
addGo('block/undeliverable', [...flags({ '--product': `${P1},${P3}` }), ...REAL], () => product.fresh());
addGo('block/aweme-unknown', [...flags({ '--aweme': '9200000000000099' }), ...REAL], () => product.fresh());
addGo('block/aweme-no-permission', [...flags(), ...REAL], () => product.fresh({ awemes: [product.awemeRow({ hasShopPermission: false })] }));
addGo('block/shop-forbid', [...flags(), ...REAL], () => product.fresh({ shopLimitStatus: { shopLimitStatus: 2, reason: '店铺体验分低于60分' } }));
addGo('block/risk-reject', [...flags(), ...REAL], () => product.fresh({ riskDecision: { decision: { reject: true, rejectShowMsg: '风控拒绝' } } }));
addGo('block/picker-unavailable', [...flags(), ...REAL], () => product.fresh({ picker: { [P1]: { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: '1000000000000000555' } } } }));
addGo('block/picker-unavailable-preview', flags(), () => product.fresh({ picker: { [P2]: { info: { isCreateRoi2Limit: true, createOverallMarketingLimitAdId: '1000000000000000556' } } } }));
addGo('block/picker-not-listed', [...flags(), ...REAL], () => product.fresh({ picker: { [P1]: null } }));
addGo('block/several', [...flags({ '--product': `${P1},${P3}` }), ...REAL], () => product.fresh({ takenNames: new Set([NAME]), dangerWords: ['违禁词'] }));

// ---- 放量 ------------------------------------------------------------------------------------------------------------------------------
const nobidState = () => product.fresh({ whitelist: product.NOBID_WHITELIST });
addGo('nobid/preview', product.nobidFlags(), nobidState);
addGo('nobid/run', [...product.nobidFlags(), ...REAL], nobidState);
addGo('nobid/not-allowed', [...product.nobidFlags(), ...REAL], () => product.fresh());
addGo('nobid/aigc-off', [...product.nobidFlags({ '--aigc': 'off' }), ...REAL], nobidState);

// ---- usage errors (nothing may be made) -------------------------------------------------------------------------------------------------
for (const [id, argv] of Object.entries({
    'usage/no-name': flags({ '--name': null }),
    'usage/no-aweme': flags({ '--aweme': null }),
    'usage/no-product': flags({ '--product': null }),
    'usage/no-budget': flags({ '--budget': null }),
    'usage/no-qcpx': flags({ '--qcpx': null }),
    'usage/no-roi': flags({ '--roi': null }),
    'usage/budget-low': flags({ '--budget': '299' }),
    'usage/roi-high': flags({ '--roi': '10001' }),
    'usage/bid': flags({ '--bid': 'sideways' }),
    'usage/start-only': flags({ '--start': '2026-10-19' }),
    'usage/aigc': flags({ '--aigc': 'maybe' }),
    'usage/transport-http': [...flags(), ...REAL, '--transport', 'http'],
    'usage/aavid': [...flags(), '--aavid', 'abc'],
})) addGo(id, argv, () => product.fresh());

// ---- --pause-after-create ---------------------------------------------------------------------------------------------------------------
const PAUSE = ['--pause-after-create'];
addPause('pause/preview', [...flags(), ...PAUSE], () => product.fresh());
addPause('pause/run', [...flags(), ...PAUSE, ...REAL], () => product.fresh());
addPause('pause/run-future', [...flags({ '--start': '2026-10-19', '--end': '2026-10-20' }), ...PAUSE, ...REAL], () => product.fresh());
addPause('pause/blocked', [...flags(), ...PAUSE, ...REAL], () => product.fresh({ takenNames: new Set([NAME]) }));
for (const mode of PAUSE_MODES) addPause(`pause/mode/${mode}`, [...flags(), ...PAUSE, ...REAL], () => product.fresh({ pause: mode }));
for (const mode of ['refuse', 'lost', 'wall', 'noid', 'orderonly', 'noid-lost']) addPause(`pause/create/${mode}`, [...flags(), ...PAUSE, ...REAL], () => product.fresh({ write: mode }));

/** The digest of exact bytes: the method, the URL with its query, the headers and the body of each request, in order. */
export const bytesOf = (list) => sha(JSON.stringify(list.map((s) => ({ method: s.method, url: s.url, headers: s.headers, body: s.body }))));

/** The digest record of one scenario run: the readable parts and the digests of the exact bytes — of every request that left, and of what the run printed on stdout and on stderr. */
export function digestOf(r) {
    let overall = null;
    try { overall = JSON.parse(r.out).overall ?? null; } catch { /* a usage error prints no result */ }
    const writes = r.factory.sent.filter((s) => s.method === 'POST' && (s.path === product.P.create || s.path === '/ad/api/pmc/v1/batch_update_operation'));
    return {
        code: r.code, overall, requests: r.factory.sent.length, writes: writes.length,
        requestsDigest: bytesOf(r.factory.sent), outDigest: sha(r.out), errDigest: sha(r.err),
    };
}

/** Runs every scenario (or the ones named) and returns { id: record }; with `withRuns`, { id: { record, run } } so a test can look at the run itself. */
export async function recordAll(only = null, { withRuns = false } = {}) {
    const out = {};
    for (const [id, scenario] of Object.entries(SCENARIOS)) {
        if (only !== null && !only.includes(id)) continue;
        const r = await reproducibly(() => scenario.run());
        out[id] = withRuns ? { record: digestOf(r), run: r } : digestOf(r);
    }
    return out;
}

// ---- the body of the 全域 create, for a grid of inputs ----------------------------------------------------------------------------------
const USER = '9200000000000011';
const row = (id, over = {}) => ({ id, channel: null, tags: undefined, ...over });
const SCHEDULES = {
    long: { scheduleType: 1 },
    window: { scheduleType: 2, startDate: 1792000000, endDate: 1792086399 },
};
const ESTIMATE = { isShowEstimate: true, minEstimateConvert: '12', estimateConvert: '16', estimateRoi: 2.6, minEstimateRoi: 2.1 };

/** The inputs of the grid: id -> the argument of buildUniProductBody. */
export const BODY_GRID = {};
for (const bid of ['custom', 'nobid']) {
    for (const [scheduleName, schedule] of Object.entries(SCHEDULES)) {
        for (const qcpx of [1, 2]) {
            for (const aigc of [null, false, true]) {
                for (const deleteProductMaterials of [false, true]) {
                    for (const rows of [[row(P1)], [row(P1, { channel: 3, tags: [101, 102] }), row(P2, { tags: [7] })]]) {
                        const id = `${bid}/${scheduleName}/qcpx${qcpx}/aigc-${aigc}/del-${deleteProductMaterials}/products-${rows.length}`;
                        BODY_GRID[id] = {
                            aavid: AAVID, aweme: { userId: USER, nickName: '测试昵称甲' }, products: rows, bid, budgetUnits: bid === 'custom' ? '30050000' : '5000000',
                            roi: bid === 'custom' ? 2.5 : null, estimate: bid === 'nobid' ? ESTIMATE : null, schedule, qcpx, aigc, deleteProductMaterials, name: '测试商品全域A',
                        };
                    }
                }
            }
        }
    }
}

/** The digest of buildUniProductBody for every input of the grid: { id: sha(JSON text of the body) }. */
export function recordBodies() {
    return Object.fromEntries(Object.entries(BODY_GRID).map(([id, input]) => [id, sha(JSON.stringify(buildUniProductBody(input).body))]));
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const recorded = { runs: await recordAll(), bodies: recordBodies() };
    process.stdout.write(`${JSON.stringify(recorded, null, 2)}\n`);
}
