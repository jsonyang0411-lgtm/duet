// Shared by the 千川 write-command tests (not a test file: no ".test." in the name). A stand-in for the platform behind the REAL
// page transport: the debugging connection is replaced by a stub, so what a command sees is exactly what the transport builds
// (its request counting, its `outcomeUnknown` for a request that may have left, its ledger labels). Nothing is opened, nothing
// leaves the process; every id, name and number the tests put behind it is made up.
import { main } from '../src/cli.mjs';
import { DyError } from '../src/errors.mjs';
import { PageTransport, pageRequest } from '../src/transport.mjs';
import { QIANCHUAN_CSRF_PROBE, QIANCHUAN_TOOLS_SDK_PROBE } from '../src/qianchuan-account.mjs';

export const AAVID = '9300000000000001';
export const OTHER_AAVID = '9300000000000002';
export const SHOP = '9100000000000001';
export const OTHER_SHOP = '9100000000000002';
export const USER = '9200000000000001';
export const GFVERSION = '1.0.0.1';

/** The answer of /ad/api/v1/account/user/info: the shop, the advertiser account (an echo of the aavid asked about) and the user. */
export const identityAnswer = ({ shop = SHOP, aavid = AAVID, user = USER } = {}) => ({
    status_code: 0, message: 'success', data: { shopInfo: { shopId: shop }, accountInfo: { advId: aavid }, userInfo: { userId: user } },
});

/** A handler result that is the transport's raw result (a wall, an empty 200, a request that never left, a timeout …). */
export const raw = (result) => ({ __raw: result });

const REQUEST_PREFIX = `(${pageRequest.toString()})(`;

/**
 * The transports of one run. `handler({ method, url, body, headers })` answers every request the page transport hands to the
 * "page": a plain object is a 200 JSON answer, `raw({...})` is the transport's own result shape, a thrown error is a lost
 * connection after hand-over. `context` is what the 千川 tab URL and page global say (null: the tab holds no account). `tabs`: how many 千川 tabs
 * were open and on how many accounts ({ candidates, accounts }; see PageTransport.tabInfo).
 */
export function pageFactory(handler, { context = { aavid: AAVID, gfversion: GFVERSION }, csrf = null, toolsSdk = true, tabs = null } = {}) {
    const state = { made: 0, closed: 0, transports: [], ledger: [], sent: [] };
    const make = (site) => {
        state.made += 1;
        const t = new PageTransport({ site, endpoint: 'http://127.0.0.1:9', openIfMissing: false, ledger: (l) => state.ledger.push(l), note() {} });
        t.tabInfo = tabs; // what the transport counted when it connected to a tab: { candidates, accounts } (null: one tab, nothing to say)
        t.conn = {
            on: () => () => {},
            close() {},
            async send(method, params) {
                if (method !== 'Runtime.evaluate') return {};
                const expression = String(params.expression);
                if (expression === QIANCHUAN_CSRF_PROBE) return { result: { value: csrf } };
                if (expression === QIANCHUAN_TOOLS_SDK_PROBE) return { result: { value: toolsSdk } };
                if (!expression.startsWith(REQUEST_PREFIX)) return { result: { value: context } };
                const payload = JSON.parse(expression.slice(REQUEST_PREFIX.length, -1));
                const url = new URL(payload.url);
                state.sent.push({ method: payload.method, url: payload.url, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: payload.headers, body: payload.body });
                const out = await handler({
                    method: payload.method, url, body: payload.body === null || payload.body === undefined ? null : JSON.parse(payload.body), headers: Object.fromEntries(payload.headers),
                });
                if (out !== null && typeof out === 'object' && Object.hasOwn(out, '__raw')) return { result: { value: { iframeXhrNative: null, ...out.__raw } } };
                return {
                    result: { value: { sent: true, status: 200, responseURL: payload.url, contentType: 'application/json', text: JSON.stringify(out), headerNames: ['content-type'], iframeXhrNative: null } },
                };
            },
        };
        const close = t.close.bind(t);
        t.close = () => { state.closed += 1; close(); };
        state.transports.push(t);
        return t;
    };
    return Object.assign(state, { make });
}

/** `dy qianchuan <name> …argv` through the real dispatch with `module` standing in for the unregistered command. */
export async function runCommand(argv, module, name, factory, { env = {}, now, onSleep } = {}) {
    const out = [];
    const err = [];
    // the waits a command asks for between its reads (ctx.sleep: the patient read-back, read-back.mjs) are recorded, never really waited; `onSleep(ms, stderrSoFar)` is told of each
    // with what the run had said on stderr by then (a test's fake clock moves by it; a test sees what was said before which wait), and `now` is the run's ctx.now (a test's fake
    // clock; none: the command's own)
    const waits = [];
    const code = await main(['qianchuan', name, ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env, sleep: async (ms) => { waits.push(ms); await onSleep?.(ms, err.join('')); }, now,
        makeTransport: factory.make, commands: { qianchuan: { [name]: module } },
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')), waits };
}

/** A DyError the way the transport throws it when the connection to the page is lost after the request was handed over. */
export const lostConnection = () => new DyError('CDP_CLOSED', 'the DevTools connection closed before Runtime.evaluate answered');

/** Every request the platform saw, as "METHOD /path" (the write is the POST). */
export const seenOf = (factory) => factory.sent.map((s) => `${s.method} ${s.path}`);
