// Shared by the tests of `qianchuan plan-create-batch` (not a test file: no ".test." in the name). The fake 千川 platform of the create tests (qianchuan-create-helpers.mjs) with the plan
// table's operation endpoint on top (qianchuan-pause-helpers.mjs), changed in the three ways a BATCH needs:
//   - every create makes a NEW plan (ids 1000000000000000201, …202, …), and its name is taken from then on (the platform refuses a name that is taken: a create that is repeated cannot pass unseen);
//   - what the n-th create and the n-th pause do is chosen per call (`state.createModes[n-1]`, `state.pauseModes[n-1]`; the modes of the create fake and of withPause), default 'ok';
//   - the quota endpoints answer (the two requests of `qianchuan quota`), and the n-th create / pause can be HELD in flight (holdNth) for the interrupt tests.
// All behind the REAL page transport and the REAL dispatcher. Every id, name and number here is made up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main } from '../src/cli.mjs';
import { QUOTA_PATHS } from '../src/commands/qianchuan/create-batch-quota.mjs';
import { beijingDate } from '../src/read.mjs';
import * as product from './qianchuan-create-helpers.mjs';
import { OP_PATH, withPause } from './qianchuan-pause-helpers.mjs';
import { lostConnection, pageFactory, raw, seenOf } from './qianchuan-write-helpers.mjs';

export { OP_PATH, lostConnection, product, raw };
export const { AAVID, AWEME, GFVERSION, OTHER_AAVID, OTHER_SHOP, P, SHOP } = product;

/** Product ids that a batch can use (all deliverable in the fake), and the ids of the plans its creates make. */
export const PRODUCTS = Array.from({ length: 25 }, (_, i) => String(1000000000000000100n + BigInt(i + 1)));
export const planIdOf = (n) => String(1000000000000000200n + BigInt(n));
export const orderIdOf = (n) => String(1000000000000000300n + BigInt(n));
/** A Beijing date `days` from now (the commands compute theirs the same way). */
export const dayFromNow = (days) => beijingDate(days);

const ok = (data) => ({ status_code: 0, message: 'success', data });

// ---- the quota answers (shapes of test/qianchuan-tools.test.mjs: numbers as strings of digits) -------------------------------------------------------------------------------------------------
const levelTable = () => [
    { level: 1, lowerCost: '0', upperCost: '30000000', quotaCount: '20', bufferQuotaCount: '25' },
    { level: 2, lowerCost: '30000000', upperCost: '300000000', quotaCount: '50', bufferQuotaCount: '60' },
    { level: 3, lowerCost: '300000000', upperCost: '-1', quotaCount: '100', bufferQuotaCount: '120' },
];
const quotaBlock = (over = {}) => ({
    advLevel: '2', mostCost: '150000000', deliveryAdCount: '5', isNewAdv: false, maxQuotaCount: '50', adLabDeliveryCount: '2', normalDeliveryCount: '3', quotaLevelList: levelTable(), ...over,
});
/** The answer of adv_quota_data; `feed` overrides fields of the feed block. */
export const diagnosisAnswer = (feed = {}) => ok({
    feedQuotaData: { ...quotaBlock(), inefficientAdData: { inefficientAdCount: '7', inefficientAdTodayCost: '8000', advTodayCost: '10000000' }, ...feed },
    searchQuotaData: quotaBlock({ advLevel: '1', maxQuotaCount: '20' }),
});
export const checkAnswer = (data = { totalQuota: '50', usedQuota: '5' }) => ok(data);

/** A fresh platform for a batch: the create fake with deliverable products, the per-call modes, the quota. `over` replaces any field. */
export function freshBatch(over = {}) {
    const state = product.fresh({
        products: Object.fromEntries(PRODUCTS.map((id, i) => [id, product.product(id, { info: { id, name: `测试商品${i + 1}`, ecpProductTagList: [101, 102] } })])),
        ...over,
    });
    state.createModes ??= [];
    state.pauseModes ??= [];
    state.createCalls = 0;
    state.pauseCalls = 0;
    state.quotaAnswers ??= { diagnosis: diagnosisAnswer(), check: checkAnswer() };
    state.quotaReads ??= [];
    state.orderOf ??= {};
    return state;
}

/** A request held in flight at the n-th call of a kind ('create' | 'pause'): `arrived` resolves when the platform has it, `release()` lets it be answered. */
export function holdNth(state, kind, nth) {
    let release;
    let arrive;
    const gate = new Promise((resolve) => { release = resolve; });
    const arrived = new Promise((resolve) => { arrive = resolve; });
    (state.holdsNth ??= []).push({ kind, nth, gate, arrive });
    const arrivedWithin = async (ms = 5000) => {
        let timer;
        try {
            return await Promise.race([arrived.then(() => true), new Promise((resolve) => { timer = setTimeout(() => resolve(false), ms); })]);
        } finally {
            clearTimeout(timer);
        }
    };
    return { arrived, arrivedWithin, release };
}
async function heldAt(state, kind, nth) {
    for (const hold of state.holdsNth ?? []) {
        if (hold.kind === kind && hold.nth === nth) {
            hold.arrive();
            await hold.gate;
        }
    }
}

/** What the n-th create does. Modes: 'ok', 'refuse', 'refuse-applied', 'noid', 'noid-lost', 'lost', 'lost-nothing', 'empty', 'wall', 'login', 'ignored'. */
async function create(state, { url, body, headers }) {
    state.bodies.push(body);
    state.headers.push(headers);
    state.createCalls += 1;
    const n = state.createCalls;
    await heldAt(state, 'create', n);
    const mode = state.createModes[n - 1] ?? 'ok';
    const id = planIdOf(n);
    const store = (mutate) => {
        const detail = product.detailFromBody(id, body);
        mutate?.(detail);
        state.plans[id] = detail;
        state.takenNames.add(body.orderName);
    };
    const refusal = { status_code: 40001, message: '日预算不满足要求' };
    const answerRaw = (status, text) => raw({ sent: true, status, responseURL: url.href, contentType: 'application/json', text, headerNames: ['content-type'] });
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
        default: throw new Error(`unknown create mode ${mode}`);
    }
}

/** The fake platform for a batch (a `pageFactory` handler). */
export function batchPlatform(state) {
    const base = product.platform(state);
    const inner = async (req) => {
        const { method, url } = req;
        if (method === 'POST' && url.pathname === product.P.create) return create(state, req);
        if (method === 'GET' && url.pathname === QUOTA_PATHS.diagnosis) { state.quotaReads.push(url.pathname); return state.quotaAnswers.diagnosis; }
        if (method === 'GET' && url.pathname === QUOTA_PATHS.check) { state.quotaReads.push(url.pathname); return state.quotaAnswers.check; }
        return base(req);
    };
    // the n-th pause: its mode is chosen per call, and it can be held
    state.onPause = async () => {
        state.pauseCalls += 1;
        state.pause = state.pauseModes[state.pauseCalls - 1] ?? 'ok';
        await heldAt(state, 'pause', state.pauseCalls);
    };
    return withPause(inner, state);
}

/**
 * `main(['qianchuan', 'plan-create-batch', …])` through the real dispatch against a fresh batch platform. Returns the run with the factory (what was sent, made / closed), the state, what the
 * command asked to wait for (`waits`, never really waited; `waitsAt`: how many requests the platform had by each wait), and — for every request the platform got — what stderr held at that
 * moment (`stderrAt`). `override(req, state)` answers a request in place of the fake when it returns something. `now` is the clock given to ctx.now; `onTransport(t, n, factory)` is told of every
 * transport the run makes (the n-th), to change it or to look at the factory; `onSleep(ms, state)` runs at each wait.
 */
export function makeGoBatch(module, name = 'plan-create-batch') {
    return async (argv, state, { env = {}, now, override, onTransport, onSleep } = {}) => {
        const out = [];
        const err = [];
        const waits = [];
        const waitsAt = [];
        const stderrAt = [];
        const handler = batchPlatform(state);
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

/**
 * The operator moves the 千川 tab to another advertiser account while a batch runs: from the `first`-th transport of the run on (1 = the batch's own, 2-4 the previews of three targets, 5-7 their
 * runs), the page's context probe answers `other` as the tab's account. Use it as `onTransport`. Whatever reads the tab's account (qianchuanContext, the identity precheck) then sees `other`.
 */
export function tabMovesTo(other, first) {
    return (t, n) => {
        if (n < first) return;
        const send = t.conn.send.bind(t.conn);
        t.conn.send = async (method, params) => {
            const out = await send(method, params);
            const value = out?.result?.value;
            if (method === 'Runtime.evaluate' && value !== null && typeof value === 'object' && value.aavid === AAVID && value.gfversion) return { result: { value: { ...value, aavid: other } } };
            return out;
        };
    };
}

// ---- the flags and files of a batch ------------------------------------------------------------------------------------------------------------------------------------------------------------
/** The flags of a compact batch of three 控成本 plans with a future start (so they deliver nothing yet), to be overridden per test (`null` drops a flag). */
export const compactFlags = (over = {}) => {
    const base = {
        '--products-each': PRODUCTS.slice(0, 3).join(','), '--name-template': 'DY批量{n}', '--aweme': AWEME, '--budget': '300', '--roi': '2.5', '--qcpx': 'off',
        '--start': dayFromNow(10), '--end': dayFromNow(11),
    };
    return Object.entries({ ...base, ...over }).flatMap(([k, v]) => (v === null ? [] : [k, v]));
};

/** The names the compact flags above make. */
export const NAMES = ['DY批量1', 'DY批量2', 'DY批量3'];

/** A temporary directory the hermetic loader removes at the end of the test process. */
export const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dy-qcb-'));

/** Writes a plan file of the given text or value into a scratch directory; returns its path. */
export function planFile(content, dir = scratch(), name = 'plan.json') {
    const file = path.join(dir, name);
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
    return file;
}

/** A target of a plan file: what a target of plan-create-uni-product's --agreement is. */
export const fileTarget = (n, over = {}) => ({
    name: `DY文件${n}`, aweme: AWEME, products: [PRODUCTS[n - 1]], bid: 'custom', budget: '300', roi: '2.5', start: dayFromNow(10), end: dayFromNow(11), qcpx: 'off', aigc: 'off', ...over,
});

// ---- reading a run ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------
/** The write requests a run made: the creates and the pauses, in order. */
export const writeRequests = (r) => r.factory.sent.filter((s) => s.method === 'POST' && (s.path === product.P.create || s.path === OP_PATH));
export const createsOf = (r) => r.factory.sent.filter((s) => s.method === 'POST' && s.path === product.P.create);
export const pausesOf = (r) => r.factory.sent.filter((s) => s.method === 'POST' && s.path === OP_PATH);
/** "METHOD /path" of every request, in order. */
export const seenPaths = (r) => r.factory.sent.map((s) => `${s.method} ${s.path}`);
/** The order names of the creates (the plan name each create asked for). */
export const createdNames = (r) => r.state.bodies.map((b) => b.orderName);
/** No secret of the fake session in what the command printed. */
export const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${SHOP}|FAKE-TOKEN|FAKE-SESSION`));
