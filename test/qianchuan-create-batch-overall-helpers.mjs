// Shared by the tests of `qianchuan plan-create-batch --scene overall` (not a test file: no ".test." in the name): the flags and the plan-file targets of a batch of 商品乘方 plans and the fake 千川
// platform they run against, on top of the products, the 抖音号 and the clock of the other batch tests (qianchuan-create-batch-helpers.mjs) and of the 乘方 create tests
// (qianchuan-create-overall-helpers.mjs). Every id, name and number here is made up.
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import { QUOTA_PATHS } from '../src/commands/qianchuan/create-batch-quota.mjs';
import * as product from './qianchuan-create-helpers.mjs';
import { PRODUCTS, createsOf, dayFromNow, holdNth, orderIdOf, pausesOf, planIdOf, writeRequests } from './qianchuan-create-batch-helpers.mjs';
import * as overall from './qianchuan-create-overall-helpers.mjs';
import { OP_PATH, withPause } from './qianchuan-pause-helpers.mjs';
import { lostConnection, pageFactory, raw, seenOf } from './qianchuan-write-helpers.mjs';

const { U1, U2, U3 } = overall;
export { PRODUCTS, U1, U2, U3, createsOf, dayFromNow, holdNth, orderIdOf, pausesOf, planIdOf, writeRequests, OP_PATH, lostConnection, raw };
export const { P } = product;

/** The plan names the compact flags below make. */
export const OVERALL_NAMES = ['DY乘方1', 'DY乘方2', 'DY乘方3'];

/**
 * The flags of a compact batch of three 商品乘方 · 控成本 plans (one pair each: product n with the 抖音号 U1) whose start is in the future (so they deliver nothing yet), with --aigc off as both real
 * runs of plan-create-overall-product had it; to be overridden per test (`null` drops a flag).
 */
export const overallCompactFlags = (over = {}) => {
    const base = {
        '--scene': 'overall', '--products-each': PRODUCTS.slice(0, 3).join(','), '--name-template': 'DY乘方{n}', '--aweme': U1, '--budget': '300', '--roi': '2.5', '--qcpx': 'off', '--aigc': 'off',
        '--start': dayFromNow(10), '--end': dayFromNow(11),
    };
    return Object.entries({ ...base, ...over }).flatMap(([k, v]) => (v === null ? [] : [k, v]));
};

/** A target of a plan file for --scene overall: what a target of plan-create-overall-product's --agreement is (one pair: product n with the 抖音号 U1, unless `over` says otherwise). */
export const overallFileTarget = (n, over = {}) => ({
    name: `DY乘方文件${n}`, pairs: [`${PRODUCTS[n - 1]}:${U1}`], bid: 'custom', budget: '300', roi: '2.5', start: dayFromNow(10), end: dayFromNow(11), qcpx: 'off', aigc: 'off', ...over,
});

/** The options a dispatcher would hand over for the compact flags above (only what the planner reads). */
export const overallOptsOf = (over = {}) => ({
    scene: 'overall', 'products-each': PRODUCTS.slice(0, 3).join(','), 'name-template': 'DY乘方{n}', aweme: U1, budget: '300', roi: '2.5', qcpx: 'off', aigc: 'off', start: dayFromNow(10), end: dayFromNow(11), ...over,
});

// ---- the fake 千川 platform of a batch of 乘方 plans -----------------------------------------------------------------------------------------------------------------------------------------
// The platform of the 乘方 create tests (qianchuan-create-overall-helpers.mjs: the multi form's 抖音号 list, the plan tables, a 乘方 plan's detail) with the plan table's operation endpoint on top
// (the pause), changed in the ways a BATCH needs, exactly as qianchuan-create-batch-helpers.mjs does for the 全域 platform:
//   - every create makes a NEW plan (ids 1000000000000000201, …202, …) that is listed in the 商品乘方 table from then on, and its name is taken (the platform refuses a name that is taken);
//   - what the n-th create and the n-th pause do is chosen per call (`state.createModes[n-1]`, `state.pauseModes[n-1]`; the modes of the 全域 batch's fake and of withPause), default 'ok';
//   - the n-th create / pause can be HELD in flight (holdNth, for the interrupt tests);
//   - the two requests of `qianchuan quota` are answered with nothing a reader accepts and RECORDED (`state.quotaReads`): a batch of 乘方 plans reads no plan quota, and a test can say so.
// All behind the REAL page transport and the REAL dispatcher.

/** A fresh platform for a batch of 乘方 plans: the 乘方 account's, with deliverable products and the per-call modes. `over` replaces any field. */
export function freshOverallBatch(over = {}) {
    const state = overall.fresh({
        products: Object.fromEntries(PRODUCTS.map((id, i) => [id, product.product(id, { info: { id, name: `测试商品${i + 1}`, ecpProductTagList: [101, 102] } })])),
        ...over,
    });
    state.createModes ??= [];
    state.pauseModes ??= [];
    state.createCalls = 0;
    state.pauseCalls = 0;
    state.quotaReads = [];
    return state;
}

async function heldAt(state, kind, nth) {
    for (const hold of state.holdsNth ?? []) {
        if (hold.kind === kind && hold.nth === nth) {
            hold.arrive();
            await hold.gate;
        }
    }
}

/**
 * What the n-th create does. Modes: 'ok', 'refuse', 'refuse-applied', 'noid', 'noid-lost', 'lost', 'lost-nothing', 'empty', 'wall', 'login', 'ignored' (the plan is made with another name and budget),
 * 'stranger' (the plan is made, and the answer names ANOTHER plan, `state.strangerId`, one that exists with another name — the case plan-create-overall-product's pause kind checks for).
 */
async function create(state, { url, body, headers }) {
    state.bodies.push(body);
    state.headers.push(headers);
    state.createCalls += 1;
    const n = state.createCalls;
    await heldAt(state, 'create', n);
    const mode = state.createModes[n - 1] ?? 'ok';
    const id = planIdOf(n);
    const stored = Object.keys(state.plans).length;
    const store = (mutate) => {
        state.currentBody = body;
        const detail = product.detailFromBody(id, body);
        state.tamper(detail); // the 乘方 shape (overallize), then the test's own
        mutate?.(detail);
        state.plans[id] = detail;
        state.takenNames.add(body.orderName);
    };
    const refusal = { status_code: 40001, message: '日预算不满足要求' };
    const ok = (data) => ({ status_code: 0, message: 'success', data });
    const answerRaw = (status, text) => raw({ sent: true, status, responseURL: url.href, contentType: 'application/json', text, headerNames: ['content-type'] });
    try {
        switch (mode) {
            case 'ok': store(); return ok({ adId: id, orderId: orderIdOf(n) });
            case 'refuse': return refusal;
            case 'refuse-applied': store(); return refusal;
            case 'noid': store(); return ok({});
            case 'noid-lost': return ok({});
            case 'lost': store(); throw lostConnection();
            case 'lost-nothing': throw lostConnection();
            case 'empty': store(); return answerRaw(200, '');
            case 'wall': return answerRaw(429, '{}');
            case 'login': return { status_code: 40101, message: '登录信息已失效，请重新登录' };
            case 'ignored': store((d) => { d.adDetailInfo.name = '别的名字'; d.adDetailInfo.budget = '1'; }); return ok({ adId: id, orderId: orderIdOf(n) });
            case 'stranger': store(); return ok({ adId: state.strangerId, orderId: orderIdOf(n) });
            default: throw new Error(`unknown create mode ${mode}`);
        }
    } finally {
        // (the platform's side effects of a create it APPLIED — whether or not the answer got back)
        if (Object.keys(state.plans).length > stored) state.afterCreate?.(state);
    }
}

/** The fake platform for a batch of 乘方 plans (a `pageFactory` handler). */
export function batchPlatformOverall(state) {
    const inner = overall.platform(state);
    const handler = async (req) => {
        const { method, url } = req;
        if (method === 'POST' && url.pathname === product.P.create) return create(state, req);
        if (method === 'GET' && (url.pathname === QUOTA_PATHS.diagnosis || url.pathname === QUOTA_PATHS.check)) {
            state.quotaReads.push(url.pathname);
            return { status_code: 0, message: 'success', data: {} };
        }
        return inner(req);
    };
    // the n-th pause: its mode is chosen per call, and it can be held
    state.onPause = async () => {
        state.pauseCalls += 1;
        state.pause = state.pauseModes[state.pauseCalls - 1] ?? 'ok';
        await heldAt(state, 'pause', state.pauseCalls);
    };
    return withPause(handler, state);
}

/**
 * `main(['qianchuan', name, …])` through the real dispatch against a fresh batch platform of 乘方 plans (`module` stands in for the command). Returns the run with the factory (what was sent, made /
 * closed), the state, what the command asked to wait for (`waits`, never really waited; `waitsAt`: how many requests the platform had by each wait) and, for every request the platform got, what
 * stderr held at that moment (`stderrAt`). `override(req, state)` answers a request in place of the fake when it returns something; `now` is the clock given to ctx.now; `onTransport(t, n, factory)` is
 * told of every transport the run makes (the n-th); `onSleep(ms, state)` runs at each wait.
 */
export function makeGoBatchOverall(module, name = 'plan-create-batch') {
    return async (argv, state, { env = {}, now, override, onTransport, onSleep } = {}) => {
        const out = [];
        const err = [];
        const waits = [];
        const waitsAt = [];
        const stderrAt = [];
        const handler = batchPlatformOverall(state);
        const factory = pageFactory(async (req) => {
            stderrAt.push([`${req.method} ${req.url.pathname}`, err.join('')]);
            const answer = override === undefined ? undefined : await override(req, state);
            return answer !== undefined ? answer : handler(req);
        });
        const make = (site, opts) => {
            const t = factory.make(site, opts);
            onTransport?.(t, factory.made, factory);
            return t;
        };
        const code = await main(['qianchuan', name, ...argv], {
            stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env,
            sleep: async (ms) => { waits.push(ms); waitsAt.push(factory.sent.length); await onSleep?.(ms, state); },
            ...(now === undefined ? {} : { now }), makeTransport: make, commands: { qianchuan: { [name]: module } },
        });
        assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
        return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')), waits, waitsAt, factory, state, seen: seenOf(factory), stderrAt };
    };
}

/** The flags of the single command (plan-create-overall-product) for target `k` of the compact batch above: the same plan, spelled as that command takes it (`null` drops a flag). */
export const singleOverallFlags = (k, over = {}) => Object.entries({
    '--name': `DY乘方${k}`, '--product': PRODUCTS[k - 1], '--aweme': U1, '--budget': '300', '--roi': '2.5', '--qcpx': 'off', '--aigc': 'off', '--start': dayFromNow(10), '--end': dayFromNow(11), ...over,
}).flatMap(([key, v]) => (v === null ? [] : [key, v]));

/** The requests a run asked the platform for, by their path (the quota's two among them, were they asked). */
export const quotaPaths = Object.values(QUOTA_PATHS);

/** The detail of an existing 乘方 plan with another name than any a batch makes: what a create's answer may wrongly name (state.strangerId). */
export const STRANGER = '1000000000000000555';
export const withStranger = (over = {}) => {
    const state = freshOverallBatch(over);
    state.strangerId = STRANGER;
    state.plans[STRANGER] = overall.overallDetail(STRANGER, { over: { name: '别人的乘方计划' } });
    state.overallListed.push({ id: STRANGER, name: '别人的乘方计划' });
    return state;
};
