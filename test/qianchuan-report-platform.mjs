// A fake 千川 platform for the download-task WRITE commands (report-export-submit, report-download-delete, report-download-regenerate; not a test file: no ".test." in the
// name), behind the REAL page transport (see qianchuan-write-helpers.mjs). It answers only in shapes the page's own code reads or a capture shows: the task list
// ({ data: { downloadTaskDtOs, pagination: { totalNum } } }), the module configuration (the captured ModuleInfo shape), and `{ status_code, message, data }` for the
// write endpoints. Every id, name and number here is made up.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { main } from '../src/cli.mjs';
import {
    AAVID, GFVERSION, OTHER_SHOP, SHOP, identityAnswer, lostConnection, pageFactory, raw, seenOf,
} from './qianchuan-write-helpers.mjs';
import { withSdk } from './qianchuan-report-sdk.mjs';

export { AAVID, GFVERSION, OTHER_SHOP, SHOP, lostConnection, pageFactory, raw, seenOf };

/** The clock of the tests: 2026-09-30 12:00 Beijing time. */
export const NOW = Date.parse('2026-09-30T12:00:00+08:00');
export const NOW_S = Math.floor(NOW / 1000);
export const TAG = '7418840603285848115';
export const OTHER_TAG = '7264481899911839804';
export const LIST_PATH = '/ad/api/tool/v1/task/download/list';
export const UPDATE_PATH = '/ad/api/tool/v1/task/download/update';
export const STAT_PATH = '/ad/api/data/v1/common/statQuery';
export const CONFIG_PATH = '/ad/api/data/v1/common/getUserConfAndDataSet';
export const WRITE_PATHS = [UPDATE_PATH, STAT_PATH];
export const DATASET = 'qianchuan_common_ad_long_time_stats';
export const ID = (n) => String(7400000000000000000n + BigInt(n));

/** One task of the list as the platform sends it. Each field has its own value (the id, the hour, the name, the link). */
export const task = (n, over = {}) => ({
    downloadId: ID(n), downloadStatus: 2, createTime: NOW_S - n * 3600, downloadFileName: `导出文件${n}.csv`, downloadUrl: `https://files.example.invalid/f${n}`, downloadTags: [TAG], ...over,
});

const entry = (name, over = {}) => ({ Name: name, NameZh: `${name}中文`, MetricItemInfo: { Unit: 1 }, SupportDownload: true, ...over });
/** The captured shape of the module configuration, with the given metric names (and one dimension). */
export const configAnswer = (metrics = ['stat_cost_for_roi2', 'pay_order_count', 'total_pay_order_gmv'], key = DATASET) => ({
    status_code: 0, message: 'success',
    data: { ModuleInfo: { ModuleId: '7418098267902181426', DataSetInfo: { Identifier: key, Name: '测试数据集', DataSetGroupInfos: [{ GroupKey: 'g1', MetricOrDimension: [...metrics.map((m) => entry(m)), { Name: 'ecp_app_id', NameZh: '下单平台' }] }] } } },
});

const seconds = (text) => Math.floor(Date.parse(`${text.replace(' ', 'T')}+08:00`) / 1000);

/**
 * The fake platform. `state.tasks` holds the tasks (raw rows); `state.write` decides what a WRITE endpoint does:
 *   'ok' applies it and answers success            'ignored' answers success and does not apply it        'refuse' answers a business refusal, applies nothing
 *   'nodata' / 'nulldata' / 'falsedata' apply it and answer success with no / null / false data (the page reads that as "not done")    'truedata' / 'listdata' apply it, truthy data
 *   'lost' applies it, then the connection drops   'empty' applies it, answers an empty 200                'wall' answers 429        'login' answers the login words
 *   for the export also:  'double' creates two tasks   'notag' creates a task without the scene   'concurrent' creates ours and another export's   'instant' (regenerate) finishes at once
 *   a list that lags behind the write (counted in list requests made AFTER the write; nothing in the list changes before it is applied):
 *     'lag' answers success and the list shows the change from the second list request after the write     'slowlag' the same from the tenth (longer than a read-back waits: four reads)
 *     'lostlag' as 'lag', and the connection drops after the write was sent (the answer is lost)
 *     `state.lagAfter` = n makes the n list requests after the write show the state from before, whatever the lagging mode (default: 1 for lag and lostlag, 9 for slowlag)
 * `state.metrics` are the metric names of the module configuration; `state.configBroken` replaces its answer; `state.listBroken(query)` replaces a list answer (undefined: no replacement);
 * `state.lieTotal(rows)` makes the list claim another total (a listing that cannot be read to its end). `state.bodies` / `state.updates` collect every write.
 */
export function platform(state) {
    let nextId = 900;
    const created = (over = {}) => {
        nextId += 1;
        return task(0, { downloadId: ID(nextId), downloadStatus: 1, createTime: NOW_S, downloadFileName: '新建导出.csv', downloadUrl: '', ...over });
    };
    // A write that lags is applied when the list request comes that is to show it — the second one after the write (lag), the tenth (slowlag) — and that request already shows it; the requests
    // before it show the state from before. (Every list request counts, also one of the same read-back that asks for a second page.)
    const tick = () => {
        if (!state.pendingApply) return;
        if (state.lagReads > 0) state.lagReads -= 1;
        else { state.pendingApply(); state.pendingApply = null; }
    };
    /** Apply the write now, or (a lagging mode) on a later list request. Not called for 'ignored': that mode never applies anything. */
    const applying = (apply) => {
        if (state.write === 'lag' || state.write === 'slowlag' || state.write === 'lostlag') {
            state.pendingApply = apply;
            state.lagReads = state.lagAfter ?? (state.write === 'slowlag' ? 9 : 1);
            return;
        }
        apply();
    };
    const list = (url) => {
        tick();
        const q = Object.fromEntries(url.searchParams);
        state.listQueries.push(q);
        if (state.listBroken) {
            // a list answer of its own for this request, or undefined: this request is answered as a list is (a test may break only the read it names)
            const broken = state.listBroken(q);
            if (broken !== undefined) return broken;
        }
        const from = seconds(q.startTime);
        const to = seconds(q.endTime);
        let rows = state.tasks.filter((r) => r.createTime >= from && r.createTime <= to && (q.tag === undefined || (r.downloadTags ?? []).includes(q.tag)) && (q.status === undefined || String(r.downloadStatus) === q.status));
        rows = [...rows].sort((a, b) => (q.sortType === '1' ? a.createTime - b.createTime : b.createTime - a.createTime));
        const total = state.lieTotal ? state.lieTotal(rows.length) : rows.length;
        const size = Number(q.pageSize);
        const at = (Number(q.page) - 1) * size;
        return { status_code: 0, message: 'success', data: { downloadTaskDtOs: rows.slice(at, at + size), pagination: { totalNum: String(total) } } };
    };
    const early = (mode) => {
        if (mode === 'wall') return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
        if (mode === 'refuse') return { status_code: 40001, message: `操作失败 ${state.shop ?? SHOP}` };
        if (mode === 'login') return { status_code: 40101, message: '登录信息已失效，请重新登录' };
        return null;
    };
    const late = (mode) => {
        if (mode === 'lost' || mode === 'lostlag') throw lostConnection();
        if (mode === 'empty') return raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] });
        // the answer's data as the page's own success test sees it: missing / null / false / 0 / "" is "not done", anything truthy is an acknowledgement
        if (mode === 'nodata') return { status_code: 0, message: 'success' };
        if (mode === 'nulldata') return { status_code: 0, message: 'success', data: null };
        if (mode === 'falsedata') return { status_code: 0, message: 'success', data: false };
        if (mode === 'truedata') return { status_code: 0, message: 'success', data: true };
        if (mode === 'listdata') return { status_code: 0, message: 'success', data: [1] };
        return { status_code: 0, message: 'success', data: {} };
    };
    return ({ method, url, body }) => {
        const p = url.pathname;
        if (p === '/ad/api/v1/account/user/info') return identityAnswer({ shop: state.shop ?? SHOP, aavid: url.searchParams.get('aavid') });
        if (p === CONFIG_PATH) {
            state.configReads.push(body);
            return state.configBroken ?? configAnswer(state.metrics);
        }
        if (p === LIST_PATH) return list(url);
        if (p === STAT_PATH) {
            state.bodies.push({ query: Object.fromEntries(url.searchParams), body });
            const mode = state.write;
            const stopped = early(mode);
            if (stopped) return stopped;
            if (mode !== 'ignored') {
                applying(() => {
                    state.tasks.push(created());
                    if (mode === 'double') state.tasks.push(created());
                    if (mode === 'concurrent') state.tasks.push(created({ downloadFileName: '别人的导出.csv' }));
                    if (mode === 'notag') { state.tasks.pop(); state.tasks.push(created({ downloadTags: [OTHER_TAG] })); }
                });
            }
            return late(mode);
        }
        if (p === UPDATE_PATH) {
            const query = Object.fromEntries(url.searchParams);
            state.updates.push(query);
            const mode = state.write;
            const stopped = early(mode);
            if (stopped) return stopped;
            if (mode !== 'ignored' && state.tasks.some((r) => r.downloadId === query.downloadId)) {
                applying(() => {
                    // the task is looked up when the write is applied: a write that lags finds it where it is by then
                    const at = state.tasks.findIndex((r) => r.downloadId === query.downloadId);
                    if (at < 0) return;
                    if (query.operateType === '3') state.tasks.splice(at, 1);
                    if (query.operateType === '1') state.tasks[at] = { ...state.tasks[at], downloadStatus: mode === 'instant' ? 2 : 1 };
                });
            }
            return late(mode);
        }
        return { status_code: 999, message: `unexpected ${p}` };
    };
}

export const fresh = (write = 'ok', tasks = [task(1), task(2), task(3, { downloadStatus: 4 })], extra = {}) => ({
    tasks, write, bodies: [], updates: [], listQueries: [], configReads: [], metrics: ['stat_cost_for_roi2', 'pay_order_count', 'total_pay_order_gmv'], lagReads: 0, pendingApply: null, ...extra,
});

/** `dy qianchuan <name> …argv` through the real dispatch with `module` standing in for the unregistered command, and the clock of the tests. */
export async function runCommand(argv, module, name, factory, { env = {}, now = NOW } = {}) {
    const out = [];
    const err = [];
    // the waits a command asks for between its reads (ctx.sleep: the patient read-back, read-back.mjs) are recorded, never really waited
    const waits = [];
    const code = await main(['qianchuan', name, ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env, sleep: async (ms) => { waits.push(ms); },
        makeTransport: factory.make, commands: { qianchuan: { [name]: module } }, now: () => now,
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')), waits };
}

/** A runner for one command module: every run asserts its cleanup (as many transports closed as made; a usage error made none). */
export function makeGo(module, name) {
    return async function go(argv, state, { env = {}, context, csrf, sdk, expectMade = 1 } = {}) {
        // `csrf` is the value of the tab's csrftoken cookie (the write context probes for it); null / absent: the tab has none. `sdk`: what the tab's page SDK answers the probe (see qianchuan-report-sdk.mjs)
        const factory = pageFactory(platform(state), { ...(context === undefined ? {} : { context }), ...(csrf === undefined ? {} : { csrf }) });
        if (sdk !== undefined) withSdk(factory, sdk);
        const r = await runCommand(argv, module, name, factory, { env });
        assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
        assert.equal(factory.made, expectMade, `transports made (${argv.join(' ')})`);
        return { ...r, factory, seen: seenOf(factory), state };
    };
}

export const item = (r, index = 0) => r.json().items[index];
export const writesOf = (r) => r.factory.sent.filter((s) => WRITE_PATHS.includes(s.path));
export const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${SHOP}|${OTHER_SHOP}`));

/**
 * The tools request layer's signature on a GET or a POST, recomputed from what was sent (the formula of report-common.mjs / material-write-common.mjs). With `csrf` (the
 * tab's csrftoken cookie) the request also carries it as X-CSRFToken, last; without, no such header is sent.
 */
export function assertSigned(sent, { csrf = null } = {}) {
    const names = sent.headers.map(([k]) => k);
    assert.deepEqual(names, [...(sent.method === 'POST' ? ['Content-Type', 'qc-date', 'qc-key', 'qc-auth'] : ['qc-date', 'qc-key', 'qc-auth']), ...(csrf === null ? [] : ['X-CSRFToken'])]);
    const h = Object.fromEntries(sent.headers);
    if (csrf !== null) assert.equal(h['X-CSRFToken'], csrf, 'the cookie value, copied as the page copies it');
    assert.match(h['qc-date'], /^\d{13}$/);
    assert.match(h['qc-key'], /^[0-9a-z]{8}$/);
    assert.match(h['qc-auth'], /^[0-9a-f]{32}$/);
    const data = sent.method === 'POST' ? sent.body : JSON.stringify(Object.fromEntries(new URL(sent.url).searchParams)).replace(/"/g, '');
    const text = [h['qc-key'], [data, sent.method, sent.path, h['qc-date']].join('M#N'), h['qc-key']].join('X&Y').toUpperCase();
    assert.equal(h['qc-auth'], crypto.createHash('md5').update(text).digest('hex'), 'qc-auth signs what was sent');
    assert.ok(Math.abs(Date.now() - Number(h['qc-date'])) < 60000, 'qc-date is now, in milliseconds');
}
