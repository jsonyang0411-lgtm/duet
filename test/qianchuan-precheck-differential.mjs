// Shared by the differential test of the product picker's check (not a test file: no ".test." in the name): the scenarios in which `qianchuan plan-create-uni-product` (with and without
// `--pause-after-create`) and `qianchuan plan-edit-products` (adding, removing) are run against their fake platforms with products the picker marks AVAILABLE — or, for a product held by the
// shop's 全店托管 plan and for one under which the page writes a sentence without graying it, products it does NOT block — and the digests of what each run sent.
//
// The digests in test/qianchuan-precheck-differential.fixture.json were recorded from the commands as they were at main 5dcba61, BEFORE the picker check existed (the source tree of that commit, the
// test helpers of the commit that added the check: only `src/` differs). The test that compares them (qianchuan-precheck-differential.test.mjs) is the proof of what the check changed in what is
// SENT: the write requests — the create, the plan table's pause, the update of the edit form — are byte-identical (method, URL with its query, headers, body, order), and so is every other request
// except the picker's own lookups (GET list-products): the run is today's run with those reads added, nothing else.
//
// To record again (after a change that legitimately alters what the commands send): check out the source to compare with into a scratch tree, put this directory's `test/` over its `test/`, and run
//   node --import ./test/hermetic.mjs test/qianchuan-precheck-differential.mjs > test/qianchuan-precheck-differential.fixture.json
// What makes a run reproducible: the clock (Date.now: the request signature's qc-date) and Math.random (the signature's qc-key) are fixed for the length of a scenario; everything else on the
// fake platforms is made up and deterministic. Every id, name and number here is made up.
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import * as planCreateProduct from '../src/commands/qianchuan/plan-create-uni-product.mjs';
import * as planEditProducts from '../src/commands/qianchuan/plan-edit-products.mjs';
import * as product from './qianchuan-create-helpers.mjs';
import * as edit from './qianchuan-edit-form-helpers.mjs';
import { OP_PATH, makeGoPause } from './qianchuan-pause-helpers.mjs';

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

const createGo = makeGoPause(planCreateProduct, 'plan-create-uni-product');
const editGo = edit.makeGo(planEditProducts, 'plan-edit-products');
const EXPECT = ['--expect-shop-id', product.SHOP, '--expect-aavid', product.AAVID];
const PAUSE = ['--pause-after-create'];

/** A product held by the shop's 全店托管 plan (the picker's isInUniPromShop): selectable, so the page lets the operator pick it. */
const HELD = { info: { isInUniPromShop: true } };
/** A product under which the page writes a sentence without graying the row (the shop authorization status 0). */
const SENTENCE = { info: { roi2ShopAuthStatus: 0 } };

/** The scenarios: id -> { command, run() }. Each run() makes a fresh fake platform and goes through the real dispatch. */
export const SCENARIOS = {};
const add = (id, command, run) => { SCENARIOS[id] = { command, run }; };
const create = (id, argv, state, go = createGo) => add(id, 'plan-create-uni-product', () => go(argv, state()));
const editing = (id, argv, state) => add(id, 'plan-edit-products', () => editGo(argv, state()));

const custom = (extra = []) => [...product.flags(), ...extra];
const nobid = (extra = []) => [...product.nobidFlags(), ...extra];
const nobidState = (over = {}) => product.fresh({ whitelist: product.NOBID_WHITELIST, ...over });

// the 控成本 plan of the default fixture (two products), a preview, a verified create, one product, dates and switches, with the identity check
create('product/preview', custom(), () => product.fresh());
create('product/ok', custom(['--execute']), () => product.fresh());
create('product/one-product', [...product.flags({ '--product': product.P1 }), '--execute'], () => product.fresh());
create('product/dates-switches', [...product.flags({ '--start': '2026-10-12', '--end': '2026-10-14', '--qcpx': 'on', '--aigc': 'off' }), '--execute'], () => product.fresh());
create('product/identity', custom(['--execute', ...EXPECT]), () => product.fresh());
// the 放量 plan
create('product/nobid', nobid(['--execute']), () => nobidState());
create('product/nobid-preview', nobid(), () => nobidState());
// --pause-after-create: the create, then at once the pause (the plan table's operation request)
create('product/ok-pause', custom(['--execute', ...PAUSE]), () => product.fresh());
create('product/nobid-pause', nobid(['--execute', ...PAUSE]), () => nobidState());
create('product/preview-pause', custom(PAUSE), () => product.fresh());
// what the platform does with the create
for (const mode of ['refuse', 'lost', 'noid']) create(`product/${mode}`, custom(['--execute']), () => product.fresh({ write: mode }));
// a product the picker does not block: held by the 全店托管 plan (picking it takes it over), and one with a sentence under it that does not gray it
create('product/held', custom(['--execute']), () => product.fresh({ picker: { [product.P2]: HELD } }));
create('product/held-pause', custom(['--execute', ...PAUSE]), () => product.fresh({ picker: { [product.P1]: HELD, [product.P2]: HELD } }));
create('product/sentence', custom(['--execute']), () => product.fresh({ picker: { [product.P1]: SENTENCE } }));
create('product/held-nobid', nobid(['--execute']), () => nobidState({ picker: { [product.P1]: HELD } }));

// the edit form: a product added (the picker is asked), removed (it is not), the whole list, with a brother plan
const catalogPlan = (over = {}) => edit.fresh(over);
const twoProducts = (over = {}) => edit.fresh({ plans: { [edit.PLAN]: edit.formPlan({ products: [edit.P1, edit.P2], creatives: { [edit.P1]: edit.creative(edit.P1), [edit.P2]: edit.creative(edit.P2) }, goodsChannel: { [edit.P2]: edit.CHANNEL } }) }, ...over });
editing('edit/add-preview', ['--id', edit.PLAN, '--add', edit.P2], () => catalogPlan());
editing('edit/add', ['--id', edit.PLAN, '--add', edit.P2, '--execute'], () => catalogPlan());
editing('edit/add-two', ['--id', edit.PLAN, '--add', `${edit.P2},${edit.P3}`, '--execute'], () => catalogPlan());
editing('edit/add-nochannel', ['--id', edit.PLAN, '--add', edit.P5, '--execute'], () => catalogPlan());
editing('edit/to', ['--id', edit.PLAN, '--to', `${edit.P3},${edit.P2}`, '--from', `${edit.P2},${edit.P1}`, '--execute'], () => twoProducts());
editing('edit/remove', ['--id', edit.PLAN, '--remove', edit.P1, '--execute'], () => twoProducts());
editing('edit/remove-preview', ['--id', edit.PLAN, '--remove', edit.P1], () => twoProducts());
editing('edit/add-brother', ['--id', edit.PLAN, '--add', edit.P2, '--execute'], () => catalogPlan({ brother: edit.BROTHER, whitelist: { ...catalogPlan().whitelist, hitProductNobidAllowList: true } }));
editing('edit/add-held', ['--id', edit.PLAN, '--add', edit.P2, '--execute'], () => catalogPlan({ picker: { [edit.P2]: HELD } }));
editing('edit/add-sentence', ['--id', edit.PLAN, '--add', edit.P2, '--execute'], () => catalogPlan({ picker: { [edit.P2]: SENTENCE } }));
editing('edit/refuse', ['--id', edit.PLAN, '--add', edit.P2, '--execute'], () => catalogPlan({ write: 'refuse' }));

const isPick = (s) => s.method === 'GET' && s.path === product.P.listProducts;
const isWrite = (s) => s.method === 'POST' && (s.path === product.P.create || s.path === edit.P.update || s.path === OP_PATH);

/** The digest of exact bytes: the method, the URL with its query, the headers and the body of each request, in order. */
export const bytesOf = (list) => sha(JSON.stringify(list.map((s) => ({ method: s.method, url: s.url, headers: s.headers, body: s.body }))));
/** The write requests of a run (the create, the pause, the update of the edit form) and every request but the picker's lookups. */
export const writesOf = (r) => r.factory.sent.filter(isWrite);
export const othersOf = (r) => r.factory.sent.filter((s) => !isPick(s));

/** The digest record of one scenario run: the readable parts and the digests of the exact bytes — of the write requests, and of every request but the picker's lookups. */
export function digestOf(r) {
    let overall = null;
    try { overall = JSON.parse(r.out).overall ?? null; } catch { /* a usage error prints no result */ }
    const writes = writesOf(r);
    const others = othersOf(r);
    return { code: r.code, overall, writes: writes.length, writesDigest: bytesOf(writes), others: others.length, othersDigest: bytesOf(others) };
}

/** How many of a run's requests were the picker's lookups (the recorded fixture, taken before the check existed, has none). */
export const picksOf = (r) => r.factory.sent.filter(isPick).length;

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

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const recorded = await recordAll();
    process.stdout.write(`${JSON.stringify(recorded, null, 2)}\n`);
}
