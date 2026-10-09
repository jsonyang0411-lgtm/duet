// Shared by the tests of tools/http-write-probe.mjs (not a test file: no ".test." in the name). A fake 千川 platform behind the REAL HTTP transport: the probe is handed a stand-in `fetch`, so what it
// sees is exactly what HttpTransport builds (cookies, the anti-forgery step, header names, request counting) and what it answers to. Nothing leaves the process. Every id, name, cookie and token here is made up;
// the canaries below are values that must never appear in anything the tool prints or writes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeSessionFile } from '../src/session.mjs';
import { main } from '../tools/http-write-probe.mjs';
import { A, B, BUDGET_PATH, DETAIL_PATH, OFF, ON, detailOf, plan } from './qianchuan-plan-helpers.mjs';
import { AAVID, GFVERSION, OTHER_AAVID, OTHER_SHOP, SHOP, USER, identityAnswer } from './qianchuan-write-helpers.mjs';

export { A, AAVID, B, BUDGET_PATH, DETAIL_PATH, GFVERSION, OFF, ON, OTHER_AAVID, OTHER_SHOP, SHOP, USER, detailOf, plan };
export const LIST_PATH = '/ad/api/pmc/v1/uni-promotion/ad/list-required';
export const IDENTITY_PATH = '/ad/api/v1/account/user/info';
export const TOKEN_PATH = '/getSecsdkCsrfToken';
/** Values that exist only to be looked for in the output: a cookie, the csrftoken cookie, the anti-forgery token. */
export const COOKIE_CANARY = 'CK-CANARY-7f3a9c1e5b2d4a60';
export const CSRFCOOKIE_CANARY = 'CSRFCOOKIE-CANARY-a1b2c3d4e5f6';
export const TOKEN_CANARY = 'TOKEN-CANARY-9e8d7c6b5a4f3e2d';
export const NAME = 'DY验收计划HTTP探针';
/** The task id the fake platform answers an asynchronous budget write with. */
export const TASK_ID = '7300000000000000001';
export const OTHER_PLAN = '1000000000000000002';
/** 300 and 400 yuan, in the units the platform stores (1/100000 yuan). */
export const UNITS_300 = '30000000';
export const UNITS_400 = '40000000';

export const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
export const empty = (status = 200) => new Response('', { status, headers: { 'content-type': 'application/json' } });
const networkError = (code) => Object.assign(new TypeError('fetch failed'), { cause: { code } });

/** A paused 控成本 test plan that reads 300 yuan. */
export const testPlan = (over = {}) => plan({ ...OFF, name: NAME, budget: UNITS_300, smartBidType: 0, ...over });

/**
 * The fake platform. `state`:
 *   plans        id -> plan (see test/qianchuan-plan-helpers.mjs plan())
 *   identity     'ok' | 'wall' | 'login' | 'empty' | 'other-shop' | 'other-aavid' | 'no-shop'   (default ok)
 *   token        'ok' | 'none' (404) | 'noheader' (200, no token header: what 千川 answered on 2026-09-29) | 'header-on-error' (404 that carries the token header all the same) | 'wall' | 'lost' | 'issued-twice'   (default ok)
 *   detail       'ok' | 'empty' | 'empty-verify' (200, no body, the verification header) | 'wall' | 'login' | 'error' | 'html' | 'unknown-plan' | 'status403'  (default ok)
 *   list         'ok' | 'wall' | 'empty' | 'broken' | 'norow'                                    (default ok)
 *   write        'ok' (applies, row flag true) | 'ignored' (ok, not applied) | 'lag' (ok, applied, the first read after shows the old budget) | 'async' (isAsync true, not applied) |
 *                'noresults' (ok, applied) | 'refuse' (business code) | 'rowfalse' (code 0, a failed row) | 'rowfalse-words' (a failed row whose words hold a long number, a control character and a cookie) |
 *                'empty' (200, 0 bytes, not applied) | 'empty-applied' (200, 0 bytes, applied) |
 *                'wall' (429) | 'riskwords' (code with the risk words) | 'login' (the platform's login words) | 'status403' | 'html' | 'status500' | 'lost' (connection reset after the request left) |
 *                'timeout' | 'refused-connection' (never left) | 'echo' (a refusal that repeats the cookie, the token and the ids)
 *   afterWrite   'ok' | 'wall' | 'login' | 'broken' | 'empty' : what the read after the write does
 * `seen` collects every call: { method, path, query, headers (names lower-cased -> values), body (parsed JSON or null) }.
 */
export function fakePlatform(state) {
    state.seen = [];
    state.written = false;
    state.readsAfterWrite = 0;
    const rowOf = (id, p) => ({
        id, name: p.name, marGoal: p.marGoal, smartBidType: p.smartBidType, adOptType: p.adOptType, adDeliveryType: p.adDeliveryType, adDeliveryName: p.adDeliveryName,
        budget: p.budget, budgetMode: p.budgetMode, budgetModeView: p.budgetModeView, modifyTime: p.modifyTime,
        operation: { budgetEditOperation: { editable: p.budgetEditable, msg: p.budgetLockMessage }, optStatusOperation: { editable: p.editable, msg: p.lockMessage } },
    });
    const noPlan = () => json({ status_code: 40004, message: '计划不存在' });
    const budgetAnswer = (id, mode) => {
        const row = { flag: true, object: { objectId: id } };
        if (mode === 'async') return { status_code: 0, message: 'success', data: { isAsync: true, taskId: TASK_ID } };
        if (mode === 'noresults') return { status_code: 0, message: 'success', data: {} };
        if (mode === 'rowfalse') return { status_code: 0, message: 'success', data: { results: [{ flag: false, object: { objectId: id }, error: { errorMessage: '预算调整幅度过小' } }], isAsync: false, taskId: '0' } };
        return { status_code: 0, message: 'success', data: { results: [row], isAsync: false, taskId: '0' } };
    };
    const afterWriteProblem = (afterKind) => {
        if (afterKind === 'wall') return new Response('{}', { status: 429 });
        if (afterKind === 'login') return json({ status_code: 40101, message: '登录信息已失效，请重新登录' });
        if (afterKind === 'broken') return json({ status_code: 0, message: 'success', data: { adDetailInfo: {} } });
        if (afterKind === 'empty') return empty();
        return null;
    };
    const handle = async (url, init) => {
        const u = new URL(url);
        const method = String(init.method ?? 'GET').toUpperCase();
        const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
        let body = null;
        try { body = typeof init.body === 'string' ? JSON.parse(init.body) : null; } catch { body = null; }
        state.seen.push({ method, path: u.pathname, query: Object.fromEntries(u.searchParams), headers, body, text: typeof init.body === 'string' ? init.body : null });
        if (u.pathname === TOKEN_PATH) {
            if (state.token === 'wall') return new Response(null, { status: 429 });
            if (state.token === 'lost') throw networkError('ECONNRESET');
            if (state.token === 'none') return new Response(null, { status: 404 });
            if (state.token === 'noheader') return new Response(null, { status: 200 });
            if (state.token === 'header-on-error') return new Response(null, { status: 404, headers: { 'x-ware-csrf-token': `0,${TOKEN_CANARY},86400,x` } });
            return new Response(null, { status: 200, headers: { 'x-ware-csrf-token': `0,${TOKEN_CANARY},86400,x` } });
        }
        if (u.pathname === IDENTITY_PATH) {
            const mode = state.identity ?? 'ok';
            if (mode === 'wall') return new Response('{}', { status: 429 });
            if (mode === 'login') return json({ status_code: 40101, message: '登录信息已失效，请重新登录' });
            if (mode === 'empty') return empty();
            const aavid = u.searchParams.get('aavid');
            if (mode === 'no-shop') return json({ status_code: 0, message: 'success', data: { accountInfo: { advId: aavid }, userInfo: { userId: USER } } });
            return json(identityAnswer({ shop: mode === 'other-shop' ? OTHER_SHOP : SHOP, aavid: mode === 'other-aavid' ? OTHER_AAVID : aavid }));
        }
        if (u.pathname === DETAIL_PATH) {
            const id = u.searchParams.get('adid');
            if (state.written) {
                state.readsAfterWrite += 1;
                const problem = afterWriteProblem(state.afterWrite);
                if (problem) return problem;
            }
            const mode = state.detail ?? 'ok';
            if (mode === 'empty') return empty();
            if (mode === 'empty-verify') return new Response('', { status: 200, headers: { 'x-vc-bdturing-parameters': 'x' } });
            if (mode === 'wall') return new Response('{}', { status: 429 });
            if (mode === 'login') return json({ status_code: 40101, message: '登录信息已失效，请重新登录' });
            if (mode === 'error') return json({ status_code: 50001, message: '系统繁忙' });
            if (mode === 'html') return new Response('<html>hello</html>', { status: 200, headers: { 'content-type': 'text/html' } });
            if (mode === 'status403') return new Response('Forbidden', { status: 403 });
            if (mode === 'unknown-plan' || !Object.hasOwn(state.plans, id)) return noPlan();
            const shown = state.written && state.write === 'lag' && state.readsAfterWrite === 1 ? { ...state.plans[id], budget: state.budgetBeforeWrite } : state.plans[id];
            return json(detailOf(id, shown));
        }
        if (u.pathname === LIST_PATH) {
            if (state.written) {
                state.readsAfterWrite += 1;
                const problem = afterWriteProblem(state.afterWrite);
                if (problem) return problem;
            }
            const mode = state.list ?? 'ok';
            if (mode === 'wall') return new Response('{}', { status: 429 });
            if (mode === 'empty') return empty();
            if (mode === 'broken') return json({ status_code: 0, message: 'success', data: { adInfos: 'no' } });
            const shop = body.uniPromShopView === 2;
            const bid = body.smartBidType;
            const rows = mode === 'norow' ? [] : Object.entries(state.plans)
                .filter(([, p]) => (p.view === 'shop') === shop && (p.smartBidType ?? 0) === bid)
                .map(([id, p]) => {
                    const shown = state.written && state.write === 'lag' && state.readsAfterWrite === 1 ? { ...p, budget: state.budgetBeforeWrite } : p;
                    return rowOf(id, shown);
                });
            return json({ status_code: 0, message: 'success', data: { adInfos: rows, adGoodsMap: {}, pagination: { page: body.page, pageSize: body.page_size, totalNum: String(rows.length) }, moduleErrors: {}, sessionId: 's1' } });
        }
        if (u.pathname === BUDGET_PATH) {
            const element = body.UpdateBudgetInfos[0];
            const id = element.ID;
            const mode = state.write ?? 'ok';
            state.budgetBeforeWrite = state.plans[id]?.budget;
            const apply = () => { state.plans[id].budget = String(element.Value); state.plans[id].modifyTime = '1789500999'; state.written = true; };
            if (mode === 'ok' || mode === 'lag' || mode === 'noresults') { apply(); return json(budgetAnswer(id, mode)); }
            if (mode === 'ignored') { state.written = true; return json(budgetAnswer(id, 'ok')); }
            if (mode === 'async') { state.written = true; return json(budgetAnswer(id, 'async')); }
            if (mode === 'rowfalse') { state.written = true; return json(budgetAnswer(id, 'rowfalse')); }
            if (mode === 'rowfalse-words') {
                state.written = true;
                return json({ status_code: 0, message: 'success', data: { results: [{ flag: false, object: { objectId: id }, error: { errorMessage: `不行\u001b[2J 单号 123456789012 ${COOKIE_CANARY} ${'很长的话'.repeat(100)}` } }], isAsync: false, taskId: '0' } });
            }
            if (mode === 'refuse') { state.written = true; return json({ status_code: 40001, message: '预算调整幅度过小' }); }
            if (mode === 'empty') { state.written = true; return empty(); }
            if (mode === 'empty-applied') { apply(); return empty(); }
            if (mode === 'wall') { state.written = true; return new Response('{}', { status: 429 }); }
            if (mode === 'riskwords') { state.written = true; return json({ status_code: 11001, message: '当前环境存在风险，请稍后重试' }); }
            if (mode === 'login') { state.written = true; return json({ status_code: 40101, message: '登录信息已失效，请重新登录' }); }
            if (mode === 'status403') { state.written = true; return new Response('Forbidden', { status: 403 }); }
            if (mode === 'html') { state.written = true; return new Response('<html>blocked</html>', { status: 200, headers: { 'content-type': 'text/html' } }); }
            if (mode === 'status500') { state.written = true; return json({ status_code: 50001, message: '系统繁忙' }, 500); }
            if (mode === 'lost') { apply(); throw networkError('ECONNRESET'); }
            if (mode === 'timeout') { state.written = true; throw Object.assign(new Error('timed out'), { name: 'TimeoutError' }); }
            if (mode === 'refused-connection') throw networkError('ECONNREFUSED');
            if (mode === 'bignum') {
                apply();
                // the plan's id as a bare JSON number above 2^53 (JSON.parse rounds it): the text is built from the request's own id
                return new Response(`{"status_code":0,"message":"success","data":{"results":[{"flag":true,"object":{"objectId":${id}}}],"isAsync":false,"taskId":"0"}}`, { status: 200, headers: { 'content-type': 'application/json' } });
            }
            if (mode === 'longwords') { state.written = true; return json({ status_code: 40001, message: `拒绝${'很长的话'.repeat(200)}` }); }
            if (mode === 'ctrlwords') { state.written = true; return json({ status_code: 40001, message: '拒绝\u001b[2J第一行\n第二行\u202e\u0007结束' }); }
            if (mode === 'echo') {
                state.written = true;
                return json({ status_code: 40001, message: `拒绝 cookie=${COOKIE_CANARY} token=${TOKEN_CANARY} csrf=${CSRFCOOKIE_CANARY} shop=${SHOP} aavid=${AAVID} plan=${id} other=7777777777` });
            }
            throw new Error(`the fake platform has no write mode ${mode}`);
        }
        return json({ status_code: 999, message: `unexpected ${u.pathname}` });
    };
    const fetch = async (url, init = {}) => handle(url, init);
    return Object.assign(fetch, { state });
}

/** Paths of the business writes among the calls. */
export const writesOf = (state) => state.seen.filter((c) => c.method === 'POST' && c.path === BUDGET_PATH);
export const pathsOf = (state) => state.seen.map((c) => `${c.method} ${c.path}`);

let counter = 0;
let rootDir = null;
/** The scratch root of the scenarios, made on first use (a child process that only borrows the fake platform makes none) and removed when the process ends. */
const root = () => {
    if (rootDir === null) {
        rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-hwp-'));
        process.on('exit', () => { try { fs.rmSync(rootDir, { recursive: true, force: true }); } catch { /* best effort */ } });
    }
    return rootDir;
};

export const siteCookie = (name, value) => ({ name, value, domain: 'jinritemai.com', path: '/', hostOnly: false, secure: true, httpOnly: true, sameSite: null, expires: null });

/**
 * A scratch directory with a baseline file (the ids the platform will be asked about), a session file (cookies with canaries, the account and the version) and a report destination that
 * does not exist yet. `opts.session`: false (no session file) | { context, cookies, exportedAt }.
 */
export function scenario(opts = {}) {
    counter += 1;
    const dir = path.join(root(), String(counter));
    fs.mkdirSync(dir, { mode: 0o700 });
    const baselineFile = path.join(dir, 'baseline.json');
    fs.writeFileSync(baselineFile, JSON.stringify({ shopId: SHOP, aavid: AAVID }), { mode: 0o600 });
    const sessionFile = path.join(dir, 'session.json');
    if (opts.session !== false) {
        writeSessionFile(sessionFile, {
            sites: {
                qianchuan: {
                    source: 'chrome-cdp', exportedAt: opts.session?.exportedAt ?? new Date().toISOString(), browser: null, userAgent: 'UA-TEST/1',
                    context: opts.session?.context ?? { aavid: AAVID, gfversion: GFVERSION },
                    cookies: opts.session?.cookies ?? [siteCookie('sessionid', COOKIE_CANARY), siteCookie('csrftoken', CSRFCOOKIE_CANARY)],
                },
            },
        });
    }
    const out = path.join(dir, 'report.json');
    const plans = opts.plans ?? { [A]: testPlan() };
    const state = { plans, ...(opts.state ?? {}) };
    const platform = fakePlatform(state);
    const argv = (extra = [], { go = true, id = A, from = '300', to = '400', settle = '0' } = {}) => [
        '--plan-id', id, '--from', from, '--to', to, '--identity-from', baselineFile, '--out', out, ...(settle === null ? [] : ['--settle-ms', settle]), ...(go ? ['--go'] : []), ...extra,
    ];
    return { dir, baselineFile, sessionFile, out, state, platform, argv, env: { DY_SESSION_FILE: sessionFile, DY_HTTP_MIN_INTERVAL_MS: '0', DY_CDP_ENDPOINT: 'http://127.0.0.1:9' } };
}

/** Runs main() with the scenario's platform and files; nothing else is reachable. */
export async function run(argv, scn, extra = {}) {
    const out = [];
    const err = [];
    const sleeps = [];
    const sleepAt = [];
    const code = await main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: scn.env, fetch: scn.platform,
        sleep: async (ms) => { sleeps.push(ms); sleepAt.push(scn.state.seen.length); }, ...extra,
    });
    const reportText = fs.existsSync(scn.out) ? fs.readFileSync(scn.out, 'utf8') : null;
    return {
        code, out: out.join(''), err: err.join(''), sleeps, sleepAt, state: scn.state, reportText,
        report: reportText === null ? null : (() => { try { return JSON.parse(reportText); } catch { return null; } })(),
        everything: [out.join(''), err.join(''), reportText ?? ''].join('\n'),
    };
}
