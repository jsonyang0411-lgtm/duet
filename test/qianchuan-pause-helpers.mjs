// Shared by the tests of `--pause-after-create` (not a test file: no ".test." in the name). The fake 千川 platforms of the three create commands (qianchuan-create-helpers.mjs for the
// 推商品 and the 推直播间 plan, qianchuan-create-shop-helpers.mjs for the 全店托管 plan), with one more endpoint on top of each: the plan table's batch_update_operation, the request
// `qianchuan plan-switch` sends, in the shapes the plan table's code reads (test/qianchuan-plan-helpers.mjs). A plan the fake created is paused by it (adOptType 1) exactly as the
// plan-switch tests' fake does. Every id, name and number here is made up.
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as product from './qianchuan-create-helpers.mjs';
import * as shop from './qianchuan-create-shop-helpers.mjs';
import { lostConnection, pageFactory, raw, seenOf } from './qianchuan-write-helpers.mjs';

export const OP_PATH = '/ad/api/pmc/v1/batch_update_operation';
export const OP = `POST ${OP_PATH}`;
export const PAUSED = { adOptType: 1, adDeliveryType: 5, adDeliveryName: '已暂停', modifyTime: '1789500999' };
export { lostConnection, product, shop };

/**
 * A request held in flight: `hold.arrived` resolves when the platform has the request, `hold.release()` lets it be answered. `hold.arrivedWithin(ms)` is `arrived` that gives up: false when the
 * request did not come in time (a run that went another way must fail its test, not hang it).
 */
export function makeHold(state, name) {
    let release;
    let arrive;
    const gate = new Promise((resolve) => { release = resolve; });
    const arrived = new Promise((resolve) => { arrive = resolve; });
    state.hold ??= {};
    state.arrived ??= {};
    state.hold[name] = gate;
    state.arrived[name] = arrive;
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

/**
 * The pause endpoint on top of a create fake. `state.pause` is what it does (default 'ok'):
 *   'ok' pauses the plan, answers a per-object success       'refuse' answers a business refusal, applies nothing        'flag' answers success with flag false for the plan (a refusal by name)
 *   'lost' applies it, then the connection drops              'lost-nothing' the connection drops, nothing applied        'wall' answers 429          'login' answers the login words
 *   'ignored' answers ok and applies nothing                  'empty' applies it, answers an empty 200                    'noresults' applies it, answers success with no results
 *   'stranger' applies it but names another plan              'bignum' applies it, names the plan with a number above 2^53    'async' applies nothing, answers isAsync
 *   'noswitch' applies it, then the platform's details of the plan carry no switch (adOptType) any more        'notsent' the page could not even start the request
 *   'lag' answers ok, and the plan's details show it still ON for the next two reads (the platform's lag), then OFF
 * `state.opBodies` collects every body the endpoint was given; `state.onPause(body)` runs when the request arrives. A request can be held in flight (makeHold): 'create', 'pause', 'detail'
 * (the first read of a plan's detail only) and 'list' (the plan list the lookup by name reads).
 */
export function withPause(inner, state) {
    state.opBodies ??= [];
    state.counts ??= { create: 0, pause: 0, detail: 0, list: 0 };
    return async (req) => {
        const { method, url, body } = req;
        const key = method === 'POST' && url.pathname === product.P.create ? 'create'
            : method === 'POST' && url.pathname === OP_PATH ? 'pause'
                : method === 'GET' && url.pathname === product.P.detail ? 'detail'
                    : method === 'POST' && url.pathname === product.P.list ? 'list' : null;
        if (key !== null) state.counts[key] += 1;
        if (key === 'detail' && state.lagging) {
            // the pause was accepted and shows only after a few reads
            const l = state.lagging;
            if (l.remaining > 0) l.remaining -= 1;
            else if (!l.applied) { for (const id of l.ids) if (state.plans[id]) Object.assign(state.plans[id].adDetailInfo, PAUSED); l.applied = true; }
        }
        if (key !== null && state.hold?.[key]) {
            const gate = state.hold[key];
            if (key === 'detail') delete state.hold.detail; // one read only
            state.arrived?.[key]?.();
            await gate;
        }
        if (key !== 'pause') return inner(req);
        state.opBodies.push(body);
        await state.onPause?.(body);
        const mode = state.pause ?? 'ok';
        const ids = body.objects.map((o) => o.objectID);
        const apply = () => { for (const id of ids) if (state.plans[id]) Object.assign(state.plans[id].adDetailInfo, PAUSED); };
        const results = (idOf = (id) => id, flag = true) => ({ status_code: 0, message: 'success', data: { results: ids.map((id) => ({ flag, object: { objectId: idOf(id) }, ...(flag ? {} : { error: { errorMessage: '计划状态不允许操作' } }) })), isAsync: false, taskId: '0' } });
        switch (mode) {
            case 'ok': apply(); return results();
            case 'refuse': return { status_code: 40001, message: '操作失败' };
            case 'flag': return results((id) => id, false);
            case 'lost': apply(); throw lostConnection();
            case 'lost-nothing': throw lostConnection();
            case 'wall': return raw({ sent: true, status: 429, responseURL: url.href, contentType: 'application/json', text: '{}', headerNames: ['content-type'] });
            case 'login': return { status_code: 40101, message: '登录信息已失效，请重新登录' };
            case 'ignored': return results();
            case 'lag': state.lagging = { ids, remaining: 2, applied: false }; return results();
            case 'empty': apply(); return raw({ sent: true, status: 200, responseURL: url.href, contentType: 'application/json', text: '', headerNames: ['content-type'] });
            case 'noresults': apply(); return { status_code: 0, message: 'success', data: {} };
            case 'stranger': apply(); return results(() => '1000000000000000555');
            case 'bignum': apply(); return raw({ sent: true, status: 200, responseURL: url.href, contentType: 'application/json', text: `{"status_code":0,"message":"success","data":{"results":[{"flag":true,"object":{"objectId":${ids[0]}}}]}}`, headerNames: ['content-type'] });
            case 'async': return { status_code: 0, message: 'success', data: { isAsync: true, taskId: '7300000000000000001' } };
            case 'notsent': return raw({ sent: false, error: 'could not create the request: Failed to execute open on XMLHttpRequest' });
            case 'noswitch': apply(); for (const id of ids) delete state.plans[id]?.adDetailInfo.adOptType; return results();
            default: throw new Error(`unknown pause mode ${mode}`);
        }
    };
}

/** A clock for ctx.now: it returns the given instants in order (then keeps counting by 1000 ms), and records how often it was asked. `clock.onCall[n]` runs on the n-th call (0-based). */
export function clockOf(instants = [1_000_000, 1_000_010, 1_000_013, 1_000_250, 1_000_410]) {
    const calls = [];
    let n = 0;
    const clock = () => {
        const value = n < instants.length ? instants[n] : instants.at(-1) + 1000 * (n - instants.length + 1);
        const call = n;
        n += 1;
        calls.push(value);
        clock.onCall[call]?.(value);
        return value;
    };
    clock.calls = calls;
    clock.onCall = {};
    return clock;
}

/**
 * `main(['qianchuan', name, …])` through the real dispatch against a fresh fake with the pause endpoint. Returns the run with the factory (what was sent, made / closed) and the state;
 * `stderrAt` is, for every request the platform got, what stderr held at that moment. `now` is the clock given to ctx.now; `sleep` is recorded and never waited for. `override(req, state)`
 * answers a request in place of the fake when it returns something (a platform answer, or `raw(…)`); `undefined` leaves the request to the fake: the way to make the platform say what a
 * test needs it to say (its own words in a refusal, a refusal that nevertheless applied, a server error that carries a business code).
 */
export function makeGoPause(module, name, which = product) {
    return async (argv, state, { env = {}, now, override } = {}) => {
        const out = [];
        const err = [];
        const waits = [];
        const stderrAt = [];
        const handler = withPause(which.platform(state), state);
        const factory = pageFactory(async (req) => {
            stderrAt.push([`${req.method} ${req.url.pathname}`, err.join('')]);
            const answer = override === undefined ? undefined : await override(req, state);
            return answer !== undefined ? answer : handler(req);
        });
        const code = await main(['qianchuan', name, ...argv], {
            stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env, sleep: async (ms) => { waits.push(ms); },
            ...(now === undefined ? {} : { now }), makeTransport: factory.make, commands: { qianchuan: { [name]: module } },
        });
        assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
        return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')), waits, factory, state, seen: seenOf(factory), stderrAt };
    };
}

/** The writes a run made: the create POST and the plan table's operation POST. */
export const writeRequests = (r) => r.factory.sent.filter((s) => s.method === 'POST' && (s.path === product.P.create || s.path === OP_PATH));
