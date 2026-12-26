// 批量操作记录 (`task-history`), against a simulated platform shaped like the real answers of 2026-10-13 (docs/VALIDATION.md) with invented values, and behaving as the platform was
// probed to behave: every filter is applied (toolsType, taskStatus, timeFrom / timeTo as a CLOSED interval on createTime), a value the page does not offer is answered ok with an
// EMPTY list, the list is newest first, an empty list is {historyTaskInfo: [], total: 0}; the status of a task the platform does not know is HTTP 200 with an inner failure, "[query task]
// long task is null". Asserted: what is sent (the page's bodies, the config read, the status query), the strict reading, what is withheld without --raw (the operator's identity, the
// seller id, file links, product names — each a marker value), every filter held to the rows, the status read against the history record, the refusals before sending, and that nothing
// but reads goes out.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { HttpTransport } from '../src/http.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { main } from '../src/cli.mjs';
import { COMMANDS } from '../src/cli.mjs';
import {
    HISTORY_PAGE_MAX, POLL_STATUSES, TASK_PATHS, TASK_STATUSES, TASK_TYPES, TYPE_ALIASES, compareStatusToHistory, historyBody, historyOrder, historyWindow, historyWindowAround, parseStatus,
    parseTaskId, parseTaskTime, parseType, readHistoryPage, readTaskStatus, statusQuery,
} from '../src/ark/task-history.mjs';
import * as taskCmd from '../src/commands/task-history.mjs';
import { XhsError } from '../src/errors.mjs';
import { harness, mismatch, session, usage } from './support/http-harness.mjs';
import { runWith as runWithPlatform, failsWith as failsWithPlatform } from './support/http-harness.mjs';

// ── invented data ──

const MARK = {
    user: 'OPERATOR-NAME-MARK', ip: '203.0.113.77', seller: 'SELLER-ID-MARK-0001', account: 'ACCOUNT-NO-MARK-9', product: 'PRODUCT-NAME-MARK',
    link: 'https://files.example.invalid/failed-rows/LINK-MARK?sign=SECRET-MARK', resultLink: 'https://files.example.invalid/result/RESULT-LINK-MARK',
};
const D = (day, time) => Date.parse(`${day}T${time}+08:00`);
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** The platform's text for a time: Java's Date.toString in China Standard Time. */
function javaDate(ms) {
    const d = new Date(ms + 8 * 3600 * 1000);
    const p = (n) => String(n).padStart(2, '0');
    return `${WEEKDAYS[d.getUTCDay()]} ${MONTHS[d.getUTCMonth()]} ${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} CST ${d.getUTCFullYear()}`;
}

/** One history row as the platform sends it (key set of the real rows: failedUrl only when something failed). */
function record(n, { type = 10, typeName, status = 2, createdMs, durationMs = 20000, total = 100, failed = 0, over = {}, drop = [] } = {}) {
    const row = {
        auditInfo: { userId: 'user-mark', userName: MARK.user, ip: MARK.ip, accountNumber: MARK.account, primaryAccountNo: MARK.account, timestamp: 0 },
        taskStatus: status, sellerId: MARK.seller, taskType: type, taskTypeName: typeName ?? TASK_TYPES[type], successCount: total - failed, failedCount: failed, totalCount: total,
        createTime: createdMs, finishTime: createdMs + durationMs, taskId: String(900000 + n),
        ...(failed > 0 ? { failedUrl: MARK.link } : {}),
        ...over,
    };
    for (const k of drop) delete row[k];
    return row;
}
const RECORDS = [
    record(5, { type: 10, createdMs: D('2026-03-12', '09:30:00'), total: 120 }),
    record(4, { type: 10, createdMs: D('2026-03-11', '15:20:10'), total: 80, failed: 30 }),
    record(3, { type: 4, createdMs: D('2026-03-11', '15:19:00'), total: 20 }),
    record(2, { type: 10, createdMs: D('2026-03-10', '23:59:59'), total: 40 }),
    record(1, { type: 10, createdMs: D('2026-03-10', '00:00:00'), total: 16, failed: 1 }),
];

/** The poller's answer for a record: a finished task whose counts are in result.extraJson (the real shape), the failure summary row when something failed. */
function taskOf(rec, { status = 3, extra, result = { msg: 'done', success: true, code: 200 }, createText, over = {} } = {}) {
    const failed = rec.failedCount;
    const extraJson = extra !== undefined ? extra : JSON.stringify({
        failCount: failed, successCount: rec.successCount, total: rec.totalCount,
        ...(failed > 0 ? { failData: [{ id: 'default_fail_data_id', message: `成功设置${rec.successCount}个规格，失败${failed}个规格`, name: MARK.product, extendAttrs: { errCode: '309' } }], failUrl: MARK.link } : {}),
    });
    return {
        id: rec.taskId, status, progress: status === 3 ? 100 : 40, createTime: createText ?? javaDate(rec.createTime), finishedCount: 0, totalCount: 0, interrupted: false,
        result: extraJson === null ? { ...result } : { ...result, extraJson }, ...over,
    };
}
const TASKS = Object.fromEntries(RECORDS.map((r) => [r.taskId, taskOf(r)]));

const answer200 = (data) => ({ code: 200, success: true, msg: 'ok', data });
const answer0 = (data) => ({ code: 0, success: true, msg: '成功', data });
const CONFIG_OK = (threshold = '15') => ({ response: { success: true, msg: '', code: 200 }, configInfo: { SYNC_BATCH_THRESHOLD: threshold, NOTE_MATERIAL: 'true' } });

/**
 * The platform. cfg: records (history rows), tasks (id → task), ignore (filter names it silently drops), history (a function rewriting the answer), config (the config answer),
 * status (a function rewriting the status answer), threshold.
 */
function platform(cfg = {}) {
    const rows0 = cfg.records ?? RECORDS;
    return (r) => {
        const key = `${r.method} ${r.pathname}`;
        if (key === 'POST /api/edith/product/query_history_task') {
            const b = r.body;
            if (!Number.isInteger(b.pageNo) || b.pageNo < 1 || !Number.isInteger(b.pageSize) || b.pageSize < 1) throw new Error(`a page request the page would not send: ${r.rawBody}`);
            const drop = new Set(cfg.ignore ?? []);
            let rows = [...rows0].sort((x, y) => y.createTime - x.createTime);
            if (Array.isArray(b.toolsType) && b.toolsType.length && !drop.has('toolsType')) rows = rows.filter((x) => b.toolsType.includes(x.taskType));
            if (b.taskStatus !== undefined && !drop.has('taskStatus')) rows = rows.filter((x) => x.taskStatus === b.taskStatus);
            if (typeof b.timeFrom === 'number' && !drop.has('timeFrom')) rows = rows.filter((x) => x.createTime >= b.timeFrom);
            if (typeof b.timeTo === 'number' && !drop.has('timeTo')) rows = rows.filter((x) => x.createTime <= b.timeTo);
            const total = rows.length;
            const page = rows.slice((b.pageNo - 1) * b.pageSize, b.pageNo * b.pageSize);
            const data = { response: { success: true, code: 200 }, historyTaskInfo: page, total };
            return answer200(cfg.history ? cfg.history(data, b) : data);
        }
        if (key === 'POST /api/edith/product/get_common_config') return answer0(cfg.config ?? CONFIG_OK(String(cfg.threshold ?? 15)));
        if (key === 'GET /api/edith/product/query_task_status') {
            const t = (cfg.tasks ?? TASKS)[r.query.taskId];
            const data = t ? { response: { success: true, msg: '', code: 200 }, task: t } : { response: { success: false, msg: '[query task] long task is null', code: 500 } };
            return answer0(cfg.status ? cfg.status(data, r) : data);
        }
        throw new Error(`unexpected request ${key}`);
    };
}
const runWith = (opts, cfg) => runWithPlatform(taskCmd, platform, opts, cfg);
const failsWith = (opts, cfg, check) => failsWithPlatform(taskCmd, platform, opts, cfg, check);
const sentKeys = (h) => h.seen.map((x) => `${x.method} ${x.pathname}`);
const HISTORY = '/api/edith/product/query_history_task';
const CONFIG = '/api/edith/product/get_common_config';
const STATUS = '/api/edith/product/query_task_status';
const listOf = (rows, total = rows.length) => ({ response: { success: true, code: 200 }, historyTaskInfo: rows, total });

// ════════ the requests ════════

test('the page\'s own tables, literally (itemark module 99921 options a and n; poller module 6669 / 88542 Rr): a mistyped number would send the wrong filter', () => {
    assert.deepEqual({ ...TASK_TYPES }, {
        1: '批量修改售价', 2: '批量修改库存', 3: '批量修改标题', 4: '批量删除', 5: '导出库存明细', 6: '导出库存流水', 7: '批量清空库存', 9: '延迟发货配置', 10: '批量上下架', 11: '批量设置物流模板和发货时间',
        12: '批量设置运费模板', 14: '批量修改属性',
    });
    assert.deepEqual({ ...TYPE_ALIASES }, { price: 1, stock: 2, title: 3, delete: 4, 'export-stock': 5, 'export-stock-log': 6, 'clear-stock': 7, 'delivery-delay': 9, shelf: 10, logistics: 11, 'shipping-template': 12, attributes: 14 });
    assert.deepEqual({ ...TASK_STATUSES }, { 1: '处理中', 2: '已完成', 3: '任务失败' });
    assert.deepEqual({ ...POLL_STATUSES }, { 1: 'INIT', 2: 'RUNNING', 3: 'FINISHED', 4: 'TIMEOUT', 5: 'EXCEPTION' });
    assert.deepEqual({ ...TASK_PATHS }, { history: 'edith:/product/query_history_task', status: 'edith:/product/query_task_status' });
    assert.equal(HISTORY_PAGE_MAX, 100);
});

test('the list request: the page\'s object in its key order, the undefined values not on the wire; one type is a one-element list, none is []', () => {
    assert.equal(JSON.stringify(historyBody()), '{"pageNo":1,"pageSize":20,"toolsType":[]}', 'the page\'s own first request, byte for byte once serialised');
    assert.equal(JSON.stringify(historyBody({ page: 2, size: 100, type: 10, status: 2, timeFrom: 1000, timeTo: 2000 })), '{"pageNo":2,"pageSize":100,"toolsType":[10],"taskStatus":2,"timeFrom":1000,"timeTo":2000}');
    assert.deepEqual(Object.keys(historyBody({ type: 4, timeTo: 5 })), ['pageNo', 'pageSize', 'toolsType', 'timeTo'], 'only what is given, in the page\'s order');
    assert.deepEqual(Object.keys(historyBody({ status: 1, timeFrom: 5 })), ['pageNo', 'pageSize', 'toolsType', 'taskStatus', 'timeFrom']);
    assert.deepEqual(historyBody({ type: undefined }).toolsType, []);
    for (const bad of [{ page: 0 }, { page: -1 }, { page: 1.5 }, { page: '1' }, { size: 0 }, { size: HISTORY_PAGE_MAX + 1 }, { size: 20.5 }, { type: 999 }, { type: 8 }, { type: '10' }, { type: 10.5 }, { status: 4 }, { status: '2' },
        { status: 0 }, { timeFrom: 0 }, { timeFrom: -5 }, { timeFrom: 1.5 }, { timeTo: '5' }, { timeFrom: 2000, timeTo: 1000 }]) {
        assert.throws(() => historyBody(bad), usage, JSON.stringify(bad));
    }
    assert.doesNotThrow(() => historyBody({ timeFrom: 1000, timeTo: 1000 }), 'a window of one instant is a window (both ends are inside)');
    assert.doesNotThrow(() => historyBody({ size: HISTORY_PAGE_MAX }));
    assert.doesNotThrow(() => historyBody({ size: 1 }), 'one row a page is a page size');
    assert.doesNotThrow(() => historyBody({ timeFrom: 1 }), 'the first millisecond is a time');
    assert.doesNotThrow(() => historyBody({ timeTo: 1 }));
    assert.equal(historyBody({ page: 1 }).pageNo, 1);
});

test('the window: --from is the first millisecond of the Beijing day, --to the page\'s endOf(day) — 23:59:59.999; one end alone is allowed', () => {
    assert.deepEqual(historyWindow('2026-03-10', '2026-03-11'), { timeFrom: Date.parse('2026-03-10T00:00:00.000+08:00'), timeTo: Date.parse('2026-03-11T23:59:59.999+08:00') });
    assert.deepEqual(historyWindow('2026-03-10', '2026-03-10'), { timeFrom: 1773072000000, timeTo: 1773158399999 }, 'one whole day');
    assert.deepEqual(historyWindow('2026-03-10'), { timeFrom: 1773072000000 });
    assert.deepEqual(historyWindow(undefined, '2026-12-31'), { timeTo: Date.parse('2027-01-01T00:00:00+08:00') - 1 }, 'across a year end');
    assert.deepEqual(historyWindow(), {});
    assert.equal(historyWindow('2026-03-10', '2026-03-10').timeTo - historyWindow('2026-03-10', '2026-03-10').timeFrom, 86400000 - 1);
});

test('--type and --status: the page\'s own options by number or alias; anything else is refused (the platform answers it with an empty list that looks like "none")', () => {
    for (const [code] of Object.entries(TASK_TYPES)) assert.equal(parseType(code), Number(code));
    for (const [alias, code] of Object.entries(TYPE_ALIASES)) assert.equal(parseType(alias), code, alias);
    assert.equal(Object.keys(TYPE_ALIASES).length, Object.keys(TASK_TYPES).length, 'every type has one alias');
    assert.equal(parseType(' 10 '), 10);
    assert.throws(() => parseType(0), (e) => usage(e) && /--type "0"/.test(e.message), 'the number zero is "0", not an absent value');
    assert.throws(() => parseStatus(0), (e) => usage(e) && /--status "0"/.test(e.message));
    assert.throws(() => parseType(undefined), (e) => usage(e) && /--type ""/.test(e.message));
    for (const bad of ['999', '0', '8', '13', 'shelves', '', 'SHELF', '1.5', '-1', undefined]) assert.throws(() => parseType(bad), (e) => usage(e) && /empty list/.test(e.message), String(bad));
    assert.deepEqual(['processing', 'done', 'failed', '1', '2', '3'].map(parseStatus), [1, 2, 3, 1, 2, 3]);
    for (const bad of ['0', '4', '9', 'finished', '', undefined]) assert.throws(() => parseStatus(bad), (e) => usage(e) && /empty list/.test(e.message), String(bad));
    assert.deepEqual(Object.keys(TASK_STATUSES), ['1', '2', '3']);
});

test('--task-id: the characters of an id, no more; the status query is the page\'s {taskId} (camelCase, transform:false)', () => {
    for (const ok of ['900105', '0123456789abcdef01234567', 'a_b-C', ' 900105 ']) assert.doesNotThrow(() => parseTaskId(ok), ok);
    for (const bad of ['', '   ', 'a b', 'x'.repeat(65), '900105&taskId=1', '../etc', 'ä', undefined]) assert.throws(() => parseTaskId(bad), usage, String(bad));
    assert.equal(parseTaskId(0), '0', 'the number zero is "0", not an absent value');
    assert.deepEqual(statusQuery('900105'), { taskId: '900105' });
    assert.deepEqual(statusQuery(' 900105 '), { taskId: '900105' });
    assert.throws(() => statusQuery('a b'), usage);
});

// ════════ the history rows ════════

test('a page of the history: every row read for its id, type, state, times and counts; the operator, the seller id and the links are named, not carried', () => {
    const p = readHistoryPage(listOf(RECORDS.slice(0, 2)));
    assert.equal(p.total, 2);
    const [a, b] = p.rows;
    assert.deepEqual(a, {
        taskId: '900005', type: { code: 10, name: '批量上下架', known: true }, status: { code: 2, name: '已完成' }, createdAt: '2026-03-12 09:30:00', createdTs: D('2026-03-12', '09:30:00'),
        finishedAt: '2026-03-12 09:30:20', finishedTs: D('2026-03-12', '09:30:20'), durationSeconds: 20, counts: { total: 120, success: 120, failed: 0 }, failedFile: false, resultFile: false, errorMsg: null,
    });
    assert.deepEqual([b.counts, b.failedFile, b.status.name], [{ total: 80, success: 50, failed: 30 }, true, '已完成'], '已完成 with 30 failures: the state is not the success');
    assert.deepEqual(p.withheld, ['auditInfo', 'failedUrl', 'sellerId']);
    assert.deepEqual(p.otherFields, []);
    assert.deepEqual(p.problems, []);
    const text = JSON.stringify(p);
    for (const v of Object.values(MARK)) assert.equal(text.includes(v), false, `${v} must not be carried`);
    assert.equal('raw' in a, false);
});

test('--raw carries the row as sent, and nothing is then withheld', () => {
    const p = readHistoryPage(listOf([RECORDS[1]]), { raw: true });
    assert.deepEqual(p.rows[0].raw, RECORDS[1]);
    assert.deepEqual(p.withheld, []);
    assert.ok(JSON.stringify(p).includes(MARK.link));
});

test('an empty history is {historyTaskInfo: [], total: 0}: a real empty result — a missing list or a missing total is a changed answer, not "none"', () => {
    const p = readHistoryPage(listOf([], 0));
    assert.deepEqual([p.total, p.rows, p.withheld, p.problems], [0, [], [], []]);
    for (const bad of [null, [], 'x', {}, { ...listOf([]), historyTaskInfo: undefined }, { ...listOf([]), historyTaskInfo: null }, { ...listOf([]), historyTaskInfo: {} }, { ...listOf([]), total: undefined },
        { ...listOf([]), total: null }, { ...listOf([]), total: '0' }, { ...listOf([]), total: -1 }, { ...listOf([]), total: 1.5 }, { historyTaskInfo: [], total: 0 },
        { ...listOf([]), response: { code: 200 } }, { ...listOf([]), response: 'ok' }]) {
        assert.throws(() => readHistoryPage(bad), mismatch, JSON.stringify(bad)?.slice(0, 70));
    }
    assert.throws(() => readHistoryPage({ ...listOf([]), response: { success: false, code: 500, msg: 'platform words' } }),
        (e) => e.code === 'PLATFORM_ERROR' && /platform words/.test(e.message) && /code 500/.test(e.message) && e.platformStated === true && e.responseReceived === true);
    assert.throws(() => readHistoryPage({ ...listOf([]), response: { success: false } }), (e) => e.code === 'PLATFORM_ERROR' && /code -\): \(no message\)/.test(e.message));
});

test('the strict reading of a row: what cannot be read is a changed answer; what the page itself tolerates as absent is null, never 0', () => {
    const one = RECORDS[1];
    const bads = [
        ['not an object', 'x', /is not an object/], ['no taskId', { ...one, taskId: undefined }, /no usable taskId/], ['taskId a number', { ...one, taskId: 900004 }, /no usable taskId/],
        ['taskId empty', { ...one, taskId: '' }, /no usable taskId/], ['taskId with a space', { ...one, taskId: '21 5' }, /no usable taskId/],
        ['no taskType', { ...one, taskType: undefined }, /no taskType/], ['taskType a text', { ...one, taskType: '10' }, /no taskType/], ['no taskTypeName', { ...one, taskTypeName: undefined }, /no taskTypeName/],
        ['empty taskTypeName', { ...one, taskTypeName: '' }, /no taskTypeName/], ['no taskStatus', { ...one, taskStatus: undefined }, /no taskStatus/], ['taskStatus a text', { ...one, taskStatus: '2' }, /no taskStatus/],
        ['no createTime', { ...one, createTime: undefined }, /no createTime/], ['createTime a text', { ...one, createTime: '2026-03-11 15:20:10' }, /no createTime/], ['createTime 0', { ...one, createTime: 0 }, /no createTime/],
        ['createTime negative', { ...one, createTime: -5 }, /no createTime/], ['createTime NaN', { ...one, createTime: Number.NaN }, /no createTime/], ['createTime Infinity', { ...one, createTime: Infinity }, /no createTime/],
        ['finishTime a text', { ...one, finishTime: 'x' }, /finishTime is not Unix milliseconds/], ['finishTime 0', { ...one, finishTime: 0 }, /finishTime is not Unix milliseconds/],
        ['finishTime NaN', { ...one, finishTime: Number.NaN }, /finishTime is not Unix milliseconds/], ['totalCount negative', { ...one, totalCount: -1 }, /totalCount is not a count/],
        ['totalCount a text', { ...one, totalCount: '80' }, /totalCount is not a count/], ['successCount a float', { ...one, successCount: 1.5 }, /successCount is not a count/],
        ['failedUrl a number', { ...one, failedUrl: 5 }, /failedUrl is not a text/], ['fileUrl an object', { ...one, fileUrl: {} }, /fileUrl is not a text/],
        ['errorMsg a number', { ...one, errorMsg: 5 }, /errorMsg is not a text/], ['auditInfo a text', { ...one, auditInfo: 'x' }, /auditInfo is not an object/],
    ];
    for (const [what, row, message] of bads) {
        assert.throws(() => readHistoryPage(listOf([row])), (e) => mismatch(e) && message.test(e.message), what);
    }
    const absent = readHistoryPage(listOf([record(7, { type: 10, status: 1, createdMs: D('2026-03-13', '10:00:00'), over: {}, drop: ['totalCount', 'successCount', 'failedCount', 'finishTime', 'failedUrl'] })])).rows[0];
    assert.deepEqual([absent.counts, absent.finishedAt, absent.finishedTs, absent.durationSeconds, absent.status.name, absent.failedFile], [{ total: null, success: null, failed: null }, null, null, null, '处理中', false],
        'a task still running: the page shows "-" for the counts, and so does this: null');
    const nulls = readHistoryPage(listOf([record(8, { createdMs: D('2026-03-13', '10:00:00'), over: { failedCount: null, errorMsg: null, fileUrl: null } })])).rows[0];
    assert.equal(nulls.counts.failed, null);
    assert.equal(nulls.errorMsg, null);
    const failedTask = readHistoryPage(listOf([record(9, { type: 5, status: 3, createdMs: D('2026-03-13', '10:00:00'), over: { errorMsg: '导出失败，请稍后重试', fileUrl: MARK.resultLink } })]));
    assert.deepEqual([failedTask.rows[0].errorMsg, failedTask.rows[0].resultFile, failedTask.rows[0].status.name, failedTask.withheld.includes('fileUrl')], ['导出失败，请稍后重试', true, '任务失败', true], 'the platform\'s words are carried; the link is not');
});

test('the edges of a row: the first millisecond is a time, an empty link is no file, a one-character link is a file, a task that finished in the instant it began is not a clock problem', () => {
    const t = D('2026-03-13', '10:00:00');
    const edge = readHistoryPage(listOf([
        record(1, { createdMs: 1, durationMs: 0, total: 3 }),
        record(2, { createdMs: t, over: { failedUrl: '', fileUrl: '' } }),
        record(3, { createdMs: t, failed: 1, total: 5, over: { failedUrl: 'x' } }),
        record(4, { createdMs: t, durationMs: 10_000_000, total: 2 }),
        record(5, { createdMs: t, durationMs: 1_499, total: 2 }),
        record(6, { createdMs: t, durationMs: 1_500, total: 2 }),
    ]));
    assert.deepEqual(edge.problems, [], 'finishTime equal to createTime is a task of no duration, not a task that ran backwards');
    const [instant, empty, one, long, fast, slower] = edge.rows;
    assert.deepEqual([instant.createdTs, instant.durationSeconds], [1, 0]);
    assert.deepEqual([empty.failedFile, empty.resultFile], [false, false], 'an empty link is no file');
    assert.deepEqual([one.failedFile, one.resultFile], [true, false]);
    assert.equal(long.durationSeconds, 10_000, 'seconds, from milliseconds');
    assert.deepEqual([fast.durationSeconds, slower.durationSeconds], [1, 2], 'rounded to the second');
    assert.deepEqual(edge.withheld, ['auditInfo', 'failedUrl', 'fileUrl', 'sellerId']);
});

test('what does not add up is reported as a problem, and the row is still returned: the counts, the clock, a type or state the page does not know, a name that differs', () => {
    const p = readHistoryPage(listOf([
        record(1, { createdMs: D('2026-03-10', '10:00:00'), over: { totalCount: 99 } }),
        record(2, { createdMs: D('2026-03-10', '10:00:00'), over: { finishTime: D('2026-03-10', '09:00:00') } }),
        record(3, { type: 77, typeName: '批量新操作', createdMs: D('2026-03-10', '10:00:00') }),
        record(4, { type: 10, typeName: '批量下架', createdMs: D('2026-03-10', '10:00:00') }),
        record(5, { status: 9, createdMs: D('2026-03-10', '10:00:00') }),
    ]));
    assert.equal(p.rows.length, 5);
    assert.equal(p.problems.length, 5);
    assert.match(p.problems[0], /900001: totalCount 99 is not successCount 100 \+ failedCount 0/);
    assert.match(p.problems[1], /900002: finishTime is before createTime/);
    assert.match(p.problems[2], /900003: taskType 77 .* is not one of the page's 操作类型/);
    assert.match(p.problems[3], /900004: the platform names taskType 10 "批量下架", the page "批量上下架"/);
    assert.match(p.problems[4], /900005: taskStatus 9 is not one of the page's three/);
    assert.equal(p.rows[2].type.known, false);
    assert.equal(p.rows[4].status.name, null, 'the page would show an unknown state as 已完成; it is not guessed here');
    assert.equal(p.rows[1].durationSeconds, 0, 'a clock that runs backwards is a problem, not a negative duration');
});

test('fields nobody has seen are listed by name (a changed answer shows), not read', () => {
    const p = readHistoryPage(listOf([{ ...RECORDS[0], newField: 'x', another: { a: 1 } }, { ...RECORDS[1], newField: 'y' }]));
    assert.deepEqual(p.otherFields, ['another', 'newField']);
    assert.equal(JSON.stringify(p.rows).includes('"x"'), false);
});

test('the list is newest first: a row older than the one after it is reported', () => {
    const rows = readHistoryPage(listOf(RECORDS)).rows;
    assert.deepEqual(historyOrder(rows), []);
    assert.deepEqual(historyOrder([]), []);
    assert.deepEqual(historyOrder(rows.slice(0, 1)), []);
    const swapped = [rows[1], rows[0], ...rows.slice(2)];
    assert.match(historyOrder(swapped)[0], /row 1 .* is older than row 2 .*not newest first/);
    assert.equal(historyOrder(swapped).length, 1, 'one problem for the list, not one per pair');
    assert.deepEqual(historyOrder([rows[0], rows[0]]), [], 'equal times are not out of order (two tasks in one second)');
    const lateSwap = [rows[0], rows[2], rows[1], rows[3], rows[4]];
    assert.match(historyOrder(lateSwap)[0], /row 2 .* is older than row 3/, 'the pair is found wherever it is, also the second and the last');
    assert.match(historyOrder([rows[0], rows[1], rows[3], rows[2]])[0], /row 3 .* is older than row 4/);
    assert.match(historyOrder([rows[0], rows[2], rows[1]])[0], /row 2 .* is older than row 3/, 'three rows, the last pair');
});

// ════════ one task's status ════════

test('the task time is Java\'s Date.toString in CST, read as Beijing time; another zone, a day that does not exist or a wrong weekday is not read', () => {
    assert.deepEqual(parseTaskTime('Mon Jan 05 09:30:15 CST 2026'), { ms: Date.parse('2026-01-05T09:30:15+08:00'), beijing: '2026-01-05 09:30:15' });
    assert.deepEqual(parseTaskTime('Sun Dec 31 23:59:59 CST 2028'), { ms: Date.parse('2028-12-31T23:59:59+08:00'), beijing: '2028-12-31 23:59:59' });
    assert.deepEqual(parseTaskTime('Thu Jan 01 00:00:00 CST 2026'), { ms: Date.parse('2026-01-01T00:00:00+08:00'), beijing: '2026-01-01 00:00:00' }, 'the first of the month, midnight');
    assert.equal(parseTaskTime('Thu Jan 01 23:59:59 CST 2026')?.beijing, '2026-01-01 23:59:59');
    assert.equal(parseTaskTime(javaDate(D('2026-03-11', '15:20:10'))).ms, D('2026-03-11', '15:20:10'));
    for (const bad of ['Mon Jan 05 09:30:15 UTC 2026', 'Mon Jan 05 09:30:15 PST 2026', 'Tue Jan 05 09:30:15 CST 2026', 'Mon Feb 30 09:30:15 CST 2026', 'Mon Jan 05 24:30:15 CST 2026', 'Mon Jan 05 09:60:15 CST 2026', 'Wed Jan 06 24:30:15 CST 2026',
        'Mon Jan 05 09:30:60 CST 2026', 'Mon Jan 00 09:30:15 CST 2026', 'Mon Jan 5 09:30:15 CST 2026', '2026-01-05 09:30:15', 'Mon Foo 05 09:30:15 CST 2026', '', null, undefined, 1773140000000]) {
        assert.equal(parseTaskTime(bad), null, String(bad));
    }
    assert.notEqual(parseTaskTime('Mon Feb 29 09:30:15 CST 2028'), undefined);
    assert.equal(parseTaskTime('Tue Feb 29 09:30:15 CST 2028')?.beijing, '2028-02-29 09:30:15', '2028 is a leap year; the 29th was a Tuesday');
    assert.equal(parseTaskTime('Mon Feb 29 09:30:15 CST 2027'), null, '2027 has no 29 February');
});

test('a finished task: the state, the counts of result.extraJson, the platform\'s own counters (0 on a finished task), the failure summary without names, the link only as a flag', () => {
    const clean = readTaskStatus({ response: { success: true, msg: '', code: 200 }, task: TASKS['900005'] }, { taskId: '900005' });
    assert.deepEqual(clean, {
        id: '900005', status: { code: 3, name: 'FINISHED' }, outcome: 'finished-clean', final: true, progress: 100, interrupted: false, createdAt: '2026-03-12 09:30:00', createdTs: D('2026-03-12', '09:30:00'),
        result: { code: 200, success: true, msg: 'done' }, counts: { total: 120, success: 120, failed: 0 }, platformCounters: { totalCount: 0, finishedCount: 0 },
        failedRows: { listed: 0, rows: [] }, failedFile: false, extraFields: ['failCount', 'successCount', 'total'], problems: [],
    });
    const failed = readTaskStatus({ response: { success: true, msg: '', code: 200 }, task: TASKS['900004'] }, { taskId: '900004' });
    assert.equal(failed.outcome, 'finished-with-failures', 'FINISHED is not success');
    assert.deepEqual(failed.counts, { total: 80, success: 50, failed: 30 });
    assert.deepEqual(failed.failedRows, { listed: 1, rows: [{ id: 'default_fail_data_id', message: '成功设置50个规格，失败30个规格', errCode: '309' }] }, 'id, the platform\'s words and the error code — not the name');
    assert.equal(failed.failedFile, true);
    assert.deepEqual(failed.extraFields, ['failCount', 'failData', 'failUrl', 'successCount', 'total']);
    assert.deepEqual(failed.problems, []);
    const text = JSON.stringify([clean, failed]);
    for (const v of [MARK.product, MARK.link]) assert.equal(text.includes(v), false, `${v} must not be carried`);
    assert.equal('raw' in failed, false);
    assert.deepEqual(readTaskStatus({ response: { success: true }, task: TASKS['900004'] }, { taskId: '900004', raw: true }).raw, TASKS['900004']);
});

test('a task not yet finished, timed out or failed: the outcome says so; the page polls INIT and RUNNING again, TIMEOUT and EXCEPTION are errors; no result object is fine while it runs', () => {
    const read = (task) => readTaskStatus({ response: { success: true }, task }, { taskId: task.id });
    const base = { id: '900010', progress: 10, createTime: javaDate(D('2026-03-13', '10:00:00')), finishedCount: 0, totalCount: 0, interrupted: false };
    const init = read({ ...base, status: 1 });
    assert.deepEqual([init.status, init.outcome, init.final, init.result, init.counts, init.failedFile, init.problems], [{ code: 1, name: 'INIT' }, 'pending', false, null, null, null, []]);
    const running = read({ ...base, status: 2, result: { msg: 'processing', extraJson: '' } });
    assert.deepEqual([running.status.name, running.outcome, running.final, running.result, running.failedFile, running.problems], ['RUNNING', 'pending', false, { code: null, success: null, msg: 'processing' }, null, []]);
    const timeout = read({ ...base, status: 4, result: { msg: '超时', success: false, code: 500 } });
    assert.deepEqual([timeout.status.name, timeout.outcome, timeout.final, timeout.result.msg], ['TIMEOUT', 'timeout', true, '超时']);
    const exception = read({ ...base, status: 5, result: { msg: '处理异常：类目不合规', code: 301, success: false, extraJson: JSON.stringify({ failData: [{ id: 'sku-1', message: '类目设置不合规' }] }) } });
    assert.deepEqual([exception.status.name, exception.outcome, exception.final, exception.result.code, exception.failedRows.rows], ['EXCEPTION', 'exception', true, 301, [{ id: 'sku-1', message: '类目设置不合规', errCode: null }]]);
    const noResult = read({ ...base, status: 3 });
    assert.equal(noResult.outcome, 'finished-unchecked', 'FINISHED with nothing to judge by is not called clean');
    assert.match(noResult.problems[0], /final state has no result object/);
    for (const code of [4, 5]) assert.match(read({ ...base, status: code }).problems[0], /final state has no result object/, `status ${code} is final too`);
    for (const code of [1, 2]) assert.deepEqual(read({ ...base, status: code }).problems, [], `status ${code} runs: no result yet is normal`);
    assert.equal(read({ ...base, status: 6, result: { msg: 'x' } }).final, false, 'a code nobody knows is not called final');
    const unknown = read({ ...base, status: 9, result: { msg: 'x' } });
    assert.deepEqual([unknown.status, unknown.outcome, unknown.final], [{ code: 9, name: null }, 'unknown', false]);
    assert.match(unknown.problems[0], /not one of the poller's codes/);
    assert.deepEqual(Object.keys(POLL_STATUSES), ['1', '2', '3', '4', '5']);
});

test('result.extraJson is a JSON text whose shape depends on the task: what is read is read, the rest is a problem or a name', () => {
    const read = (extraJson, over = {}) => readTaskStatus({ response: { success: true }, task: { ...TASKS['900005'], result: { msg: 'done', success: true, code: 200, extraJson }, ...over } }, { taskId: '900005' });
    for (const none of [undefined, null, '']) {
        const r = read(none);
        assert.deepEqual([r.counts, r.failedFile, r.extraFields, r.problems, r.outcome], [null, null, [], [], 'finished-unchecked'], String(none));
    }
    for (const [text, problem] of [['not json {', 'result.extraJson is not JSON'], ['[1,2]', 'result.extraJson is not a JSON object'], ['"text"', 'result.extraJson is not a JSON object']]) {
        const r = read(text);
        assert.deepEqual([r.problems, r.failedFile, r.counts, r.extraFields, r.outcome], [[problem], null, null, [], 'finished-unchecked'], 'unreadable is unknown, not "no failed file"');
    }
    assert.deepEqual(read('{}').problems, [], 'an empty object has nothing wrong with it');
    assert.deepEqual([read('{}').failedFile, read('{}').counts, read('{}').outcome], [false, null, 'finished-unchecked'], 'read, and it names no failed file');
    assert.match(read(JSON.stringify({ total: 5 })).problems[0], /only some of total \/ successCount \/ failCount \(total\)/);
    assert.match(read(JSON.stringify({ total: 5, successCount: 5 })).problems[0], /only some of total \/ successCount \/ failCount \(total, successCount\)/);
    assert.match(read(JSON.stringify({ total: 5, successCount: 'five', failCount: 0 })).problems[0], /not all counts/);
    assert.match(read(JSON.stringify({ total: 9, successCount: 5, failCount: 1 })).problems[0], /total 9 is not successCount 5 \+ failCount 1/);
    const imp = read(JSON.stringify({ response: { success: true }, totalCount: 10, finishedCount: 10, failUrl: MARK.link }));
    assert.deepEqual([imp.counts, imp.failedFile, imp.extraFields, imp.outcome], [null, true, ['failUrl', 'finishedCount', 'response', 'totalCount'], 'finished-with-failures'], 'an import\'s shape was never seen: named, not interpreted');
    assert.throws(() => read(5), mismatch);
    assert.throws(() => read({ a: 1 }), mismatch);
    assert.match(read(JSON.stringify({ total: 4, successCount: 4, failCount: 0, failUrl: MARK.link })).problems[0], /failed-rows file is given although failCount is 0/);
    assert.match(read(JSON.stringify({ total: 4, successCount: 2, failCount: 2 })).problems[0], /failCount is 2 but no failed-rows file/);
    const one = read(JSON.stringify({ total: 4, successCount: 3, failCount: 1 }));
    assert.deepEqual([one.outcome, one.counts.failed], ['finished-with-failures', 1], 'a single failure is a failure: FINISHED is not success');
    assert.match(one.problems[0], /failCount is 1 but no failed-rows file/);
    const summary = read(JSON.stringify({ failData: [{ id: 'default_fail_data_id', message: 'm' }] }));
    assert.deepEqual([summary.outcome, summary.failedRows.listed], ['finished-with-failures', 1], 'one failure row is a failure');
    assert.equal(read(JSON.stringify({ total: 4, successCount: 4, failCount: 0, failData: [] })).outcome, 'finished-clean');
    assert.equal(read(JSON.stringify({ failUrl: 'x' })).failedFile, true, 'a one-character link is a link');
    assert.equal(read(JSON.stringify({ failUrl: '' })).failedFile, false, 'an empty link is none');
    assert.equal(read(JSON.stringify({ failUrl: 5 })).failedFile, false);
    assert.equal(read(JSON.stringify({ total: 4, successCount: 4, failCount: 0, failData: [] })).failedFile, false);
    assert.match(read(JSON.stringify({ total: 4, successCount: 4, failCount: 0, failData: 'x' })).problems[0], /failData is not a list/);
    const odd = read(JSON.stringify({ total: 4, successCount: 4, failCount: 0, failData: [5, { id: 7, message: 8 }] }));
    assert.deepEqual(odd.failedRows.rows, [{ id: null, message: null, errCode: null }, { id: null, message: null, errCode: null }]);
    assert.equal(odd.problems.length, 1);
    assert.equal(read(JSON.stringify({ total: 4, successCount: 4, failCount: 0, failData: [{ id: 'a', message: 'm', extendAttrs: { errCode: 301 } }] })).failedRows.rows[0].errCode, null, 'an error code is read as the text the platform sends it');
});

test('the status answer must be about the task asked and say its state: another task, no task, no state, or a failure verdict is not read as an answer', () => {
    const good = { response: { success: true, msg: '', code: 200 }, task: TASKS['900005'] };
    assert.doesNotThrow(() => readTaskStatus(good, { taskId: '900005' }));
    assert.doesNotThrow(() => readTaskStatus({ ...good, task: { ...good.task, id: '0123456789ABCDEF01234567' } }, { taskId: '0123456789abcdef01234567' }), 'an object id is hex: the case does not matter');
    for (const bad of [null, [], 'x', {}, { response: { success: true } }, { response: { success: true }, task: null }, { response: { success: true }, task: [] }, { response: { success: true }, task: { ...good.task, id: '900006' } },
        { response: { success: true }, task: { ...good.task, id: undefined } }, { response: { success: true }, task: { ...good.task, id: 900005 } }, { response: { success: true }, task: { ...good.task, status: undefined } },
        { response: { success: true }, task: { ...good.task, status: '3' } }, { response: { success: true }, task: { ...good.task, status: 3.5 } }, { response: { success: true }, task: { ...good.task, result: 'done' } },
        { response: { success: true }, task: { ...good.task, progress: '100' } }, { response: { success: true }, task: { ...good.task, interrupted: 'no' } }, { response: { success: true }, task: { ...good.task, createTime: 5 } },
        { response: { success: true }, task: { ...good.task, totalCount: 'many' } }, { response: {}, task: good.task }, { task: good.task }]) {
        assert.throws(() => readTaskStatus(bad, { taskId: '900005' }), mismatch, JSON.stringify(bad)?.slice(0, 80));
    }
    for (const f of ['progress', 'totalCount', 'finishedCount']) {
        assert.throws(() => readTaskStatus({ response: { success: true }, task: { ...good.task, [f]: Number.NaN } }, { taskId: '900005' }), mismatch, `${f} NaN`);
    }
    assert.throws(() => readTaskStatus({ response: { success: false, code: 500, msg: '[query task] long task is null' } }, { taskId: '900005' }),
        (e) => e.code === 'PLATFORM_ERROR' && /code 500/.test(e.message) && /long task is null/.test(e.message) && e.platformStated === true && e.responseReceived === true);
    assert.throws(() => readTaskStatus({ response: { success: false } }, { taskId: '900005' }), (e) => e.code === 'PLATFORM_ERROR' && /code -\): \(no message\)/.test(e.message));
    const epoch = readTaskStatus({ response: { success: true }, task: { ...good.task, createTime: 'Thu Jan 01 08:00:00 CST 1970' } }, { taskId: '900005' });
    assert.deepEqual([epoch.createdAt, epoch.createdTs], [null, null], 'the epoch is no task time: it would be a window nobody can look in');
    assert.match(epoch.problems[0], /Unix epoch or before/);
    const justAfter = readTaskStatus({ response: { success: true }, task: { ...good.task, createTime: 'Thu Jan 01 08:00:01 CST 1970' } }, { taskId: '900005' });
    assert.deepEqual([justAfter.createdTs, justAfter.problems], [1000, []], 'one second after the epoch is a time');
    for (const absent of [undefined, null]) {
        const t = readTaskStatus({ response: { success: true }, task: { ...good.task, createTime: absent } }, { taskId: '900005' });
        assert.deepEqual([t.createdAt, t.createdTs, t.problems], [null, null, ['task.createTime is absent']], String(absent));
    }
    const odd = readTaskStatus({ response: { success: true }, task: { ...good.task, createTime: 'Mon Jan 05 09:30:15 UTC 2026' } }, { taskId: '900005' });
    assert.deepEqual([odd.createdAt, odd.createdTs], [null, null]);
    assert.match(odd.problems[0], /not interpreted/);
});

test('the status read against the history record of the same task: id, second, counts, failed file and state; null where one side has nothing to compare', () => {
    const rec = readHistoryPage(listOf([RECORDS[1]])).rows[0];
    const task = readTaskStatus({ response: { success: true }, task: TASKS['900004'] }, { taskId: '900004' });
    assert.deepEqual(compareStatusToHistory(task, rec), { sameTask: true, createdWithinSecond: true, counts: true, failedFile: true, state: true });
    assert.equal(compareStatusToHistory(task, { ...rec, taskId: '900999' }).sameTask, false);
    assert.equal(compareStatusToHistory(task, { ...rec, createdTs: rec.createdTs + 1000 }).createdWithinSecond, false, 'the second after is outside [T, T + 999]');
    assert.equal(compareStatusToHistory(task, { ...rec, createdTs: rec.createdTs + 999 }).createdWithinSecond, true);
    assert.equal(compareStatusToHistory(task, { ...rec, createdTs: rec.createdTs - 1 }).createdWithinSecond, false);
    assert.equal(compareStatusToHistory(task, { ...rec, counts: { ...rec.counts, failed: 29 } }).counts, false);
    assert.equal(compareStatusToHistory(task, { ...rec, counts: { total: null, success: null, failed: null } }).counts, null);
    for (const k of ['total', 'success', 'failed']) {
        assert.equal(compareStatusToHistory(task, { ...rec, counts: { ...rec.counts, [k]: null } }).counts, null, `${k} missing on the record: nothing to compare`);
    }
    assert.equal(compareStatusToHistory(task, { ...rec, counts: { ...rec.counts, total: rec.counts.total + 1 } }).counts, false);
    assert.equal(compareStatusToHistory(task, { ...rec, counts: { ...rec.counts, success: rec.counts.success + 1 } }).counts, false);
    assert.equal(compareStatusToHistory({ ...task, counts: null }, rec).counts, null);
    assert.equal(compareStatusToHistory(task, { ...rec, failedFile: false }).failedFile, false);
    assert.equal(compareStatusToHistory({ ...task, failedFile: null }, rec).failedFile, null);
    assert.equal(compareStatusToHistory(task, { ...rec, status: { code: 3, name: '任务失败' } }).state, false);
    assert.equal(compareStatusToHistory({ ...task, status: { code: 2, name: 'RUNNING' } }, rec).state, null, 'the other pairs were never seen: none is claimed');
    assert.equal(compareStatusToHistory({ ...task, createdTs: null }, rec).createdWithinSecond, null);
    assert.deepEqual(historyWindowAround(1000), { timeFrom: 1000, timeTo: 1999 });
    assert.deepEqual(historyWindowAround(1), { timeFrom: 1, timeTo: 1000 }, 'the first millisecond is a time');
    for (const bad of [0, -1, 1.5, null, undefined, '1']) assert.throws(() => historyWindowAround(bad), usage, String(bad));
});

// ════════ the command: the list ════════

test('the list: the page\'s first request, then the platform\'s synchronous limit; the rows newest first with their counts; nothing about the operator', async () => {
    const { out, h, r } = await runWith({});
    assert.deepEqual(sentKeys(h), [`POST ${HISTORY}`, `POST ${CONFIG}`], 'one page, then the config');
    assert.deepEqual(h.seen[0].body, { pageNo: 1, pageSize: 20, toolsType: [] });
    assert.equal(h.seen[0].rawBody, '{"pageNo":1,"pageSize":20,"toolsType":[]}', 'the page\'s own bytes');
    assert.deepEqual(h.seen[1].body, { configName: [25] });
    assert.deepEqual([r.view, r.total, r.read, r.complete, r.problems], ['list', 5, 5, true, []]);
    assert.deepEqual(r.rows.map((x) => x.taskId), ['900005', '900004', '900003', '900002', '900001']);
    assert.deepEqual(r.filters, { type: null, status: null, from: null, to: null });
    assert.equal(r.window, null);
    assert.deepEqual(r.filtersChecked, []);
    assert.deepEqual(r.withheld, ['auditInfo', 'failedUrl', 'sellerId']);
    assert.equal('otherFields' in r, false);
    assert.equal(out.sensitive, false);
    const text = JSON.stringify(r);
    for (const v of [...Object.values(MARK), 'user-mark']) assert.equal(text.includes(v), false, `${v} must not be in the result`);
    assert.match(r.units.counts, /null = not sent/);
    assert.match(r.units.times, /Beijing time/);
    assert.ok(r.notes.some((n) => /已完成 is the task's own, not success/.test(n)));
});

test('the synchronous limit is read from the platform and reported with where it comes from, what it means and how many tasks are at or below it', async () => {
    const { r, h } = await runWith({}, { threshold: 40 });
    assert.equal(r.syncThreshold.value, 40);
    assert.match(r.syncThreshold.source, /get_common_config .*configName.*SYNC_BATCH_THRESHOLD/);
    assert.match(r.syncThreshold.rule, /MORE than this many units asynchronously/);
    assert.match(r.syncThreshold.evidence, /chunk 9403/);
    assert.deepEqual(r.syncThreshold.tasksAtOrBelow, { count: 3, ofTasksWithACount: 5, note: r.syncThreshold.tasksAtOrBelow.note }, 'the tasks of 40, 20 and 16 units are at or below 40; 80 and 120 are not');
    assert.equal(h.seen.filter((x) => x.pathname === CONFIG).length, 1, 'read once per run');
    const none = await runWith({}, { threshold: 15 });
    assert.equal(none.r.syncThreshold.tasksAtOrBelow.count, 0, 'every task here is bigger than 15 except the one of exactly 16, which is not at or below 15');
    const edge = await runWith({}, { threshold: 16 });
    assert.equal(edge.r.syncThreshold.tasksAtOrBelow.count, 1, 'at or below: the task of 16 units is at the limit');
    for (const bad of [{ response: { success: true }, configInfo: {} }, { response: { success: true }, configInfo: { SYNC_BATCH_THRESHOLD: 15 } }, { response: { success: true }, configInfo: { SYNC_BATCH_THRESHOLD: 'many' } },
        { response: { success: true } }, { response: { success: true }, configInfo: { SYNC_BATCH_THRESHOLD: '0' } }]) {
        await failsWith({}, { config: bad }, mismatch);
    }
});

test('--raw returns the rows as sent and marks the result sensitive, with a warning; without rows there is nothing to protect', async () => {
    const { out, r, h } = await runWith({ raw: true });
    assert.equal(out.sensitive, true);
    assert.deepEqual(r.rows[1].raw, RECORDS[1]);
    assert.equal('withheld' in r, false);
    assert.ok(JSON.stringify(r).includes(MARK.user));
    assert.ok(h.notes.some((n) => /\[RAW\]/.test(n)));
    const empty = await runWith({ raw: true }, { records: [] });
    assert.equal(empty.out.sensitive, false);
});

test('paging: the page size is the page\'s 20 unless given (at most 100); --all reads every page and stops on the total; a short read says it is not complete', async () => {
    const all = await runWith({ 'page-size': '2', all: true });
    assert.deepEqual(all.h.seen.filter((x) => x.pathname === HISTORY).map((x) => [x.body.pageNo, x.body.pageSize]), [[1, 2], [2, 2], [3, 2]]);
    assert.deepEqual([all.r.total, all.r.read, all.r.complete, all.r.rows.map((x) => x.taskId)], [5, 5, true, ['900005', '900004', '900003', '900002', '900001']]);
    const one = await runWith({ 'page-size': '2' });
    assert.deepEqual([one.r.total, one.r.read, one.r.complete], [5, 2, false]);
    assert.ok(one.h.notes.some((n) => /\[INCOMPLETE\] 批量操作记录: read 2 of 5 rows/.test(n)));
    const two = await runWith({ 'page-size': '2', pages: '2' });
    assert.deepEqual([two.r.read, two.r.complete], [4, false]);
    const big = await runWith({ 'page-size': '100' });
    assert.equal(big.h.seen[0].body.pageSize, 100);
    await assert.rejects(() => runWith({ 'page-size': '101' }), usage);
    await assert.rejects(() => runWith({ 'page-size': '0' }), usage);
    await assert.rejects(() => runWith({ all: true, pages: '2' }), usage);
});

test('a platform that ignores the page number is caught: the same first row again is not read twice', async () => {
    await failsWith({ 'page-size': '2', all: true }, { history: (data) => ({ ...data, historyTaskInfo: RECORDS.slice(0, 2).sort((a, b) => b.createTime - a.createTime) }) }, mismatch);
});

test('a total that disagrees with the rows, or a row that repeats, is reported and the read is not complete', async () => {
    const short = await runWith({}, { history: (data) => ({ ...data, total: 6 }) });
    assert.equal(short.r.complete, false);
    const dup = await runWith({ 'page-size': '2', all: true }, { history: (data, b) => (b.pageNo === 2 ? { ...data, historyTaskInfo: [...data.historyTaskInfo.slice(0, 1), RECORDS[0]] } : data) });
    assert.equal(dup.r.complete, false);
    assert.ok(dup.r.problems.some((p) => /repeated across pages/.test(p)));
});

test('--type: the type is sent as the page sends it, the rows are held to it, and a platform that ignored it is an error, not a shorter list', async () => {
    const { r, h } = await runWith({ type: 'shelf' });
    assert.deepEqual(h.seen[0].body, { pageNo: 1, pageSize: 20, toolsType: [10] });
    assert.deepEqual(r.rows.map((x) => x.type.code), [10, 10, 10, 10]);
    assert.deepEqual(r.filters.type, { code: 10, name: '批量上下架' });
    assert.deepEqual(r.filtersChecked.map((e) => [e.filter, e.verdict, e.rows_checked, e.strength]), [['type', 'verified', 4, 'exact']]);
    const del = await runWith({ type: '4' });
    assert.deepEqual([del.r.total, del.r.rows[0].taskId, del.r.filters.type.name], [1, '900003', '批量删除']);
    await failsWith({ type: 'delete' }, { ignore: ['toolsType'] }, (e) => mismatch(e) && /did not apply that filter/.test(e.message));
    const none = await runWith({ type: 'price' });
    assert.deepEqual([none.r.total, none.r.rows, none.r.complete], [0, [], true], 'a type with no task is an empty list');
    assert.deepEqual(none.r.filtersChecked.map((e) => [e.filter, e.verdict, e.unverifiable.map((u) => u.reason)]), [['type', 'unverified', ['no_rows']]], 'an empty answer checks nothing, and says so');
});

test('--status: sent as taskStatus, the rows held to it', async () => {
    const records = [...RECORDS, record(6, { status: 1, createdMs: D('2026-03-13', '10:00:00'), drop: ['finishTime', 'failedUrl'] }), record(7, { status: 3, type: 5, createdMs: D('2026-03-13', '11:00:00'), over: { errorMsg: '导出失败' } })];
    const running = await runWith({ status: 'processing' }, { records });
    assert.deepEqual(running.h.seen[0].body, { pageNo: 1, pageSize: 20, toolsType: [], taskStatus: 1 });
    assert.deepEqual(running.r.rows.map((x) => [x.taskId, x.status.name, x.finishedAt]), [['900006', '处理中', null]]);
    assert.deepEqual(running.r.filtersChecked.map((e) => [e.filter, e.verdict]), [['status', 'verified']]);
    const failed = await runWith({ status: '3' }, { records });
    assert.deepEqual(failed.r.rows.map((x) => [x.taskId, x.errorMsg, x.type.name]), [['900007', '导出失败', '导出库存明细']]);
    await failsWith({ status: 'done' }, { records, ignore: ['taskStatus'] }, mismatch);
});

test('--from / --to: Beijing days sent as timeFrom and the end of the day; both ends inside; a row outside is an error; one end alone works', async () => {
    const { r, h } = await runWith({ from: '2026-03-10', to: '2026-03-10' });
    assert.deepEqual(h.seen[0].body, { pageNo: 1, pageSize: 20, toolsType: [], timeFrom: D('2026-03-10', '00:00:00'), timeTo: D('2026-03-10', '23:59:59') + 999 });
    assert.deepEqual(r.rows.map((x) => x.taskId), ['900002', '900001'], 'the rows at 00:00:00 and 23:59:59 of the day are both inside');
    assert.deepEqual(r.window, { timeFrom: D('2026-03-10', '00:00:00'), timeTo: D('2026-03-10', '23:59:59') + 999, timezone: 'Asia/Shanghai', ends: r.window.ends });
    assert.match(r.window.ends, /both inside/);
    assert.deepEqual(r.filtersChecked.map((e) => [e.filter, e.verdict, e.rows_checked, e.asked]), [['window', 'verified', 2, '2026-03-10..2026-03-10']]);
    const fromOnly = await runWith({ from: '2026-03-11' });
    assert.deepEqual(fromOnly.r.rows.map((x) => x.taskId), ['900005', '900004', '900003']);
    assert.equal('timeTo' in fromOnly.h.seen[0].body, false);
    assert.equal(fromOnly.r.window.timeTo, null);
    const toOnly = await runWith({ to: '2026-03-10' });
    assert.deepEqual(toOnly.r.rows.map((x) => x.taskId), ['900002', '900001']);
    assert.equal('timeFrom' in toOnly.h.seen[0].body, false);
    await failsWith({ from: '2026-03-11', to: '2026-03-11' }, { ignore: ['timeFrom', 'timeTo'] }, (e) => mismatch(e) && /outside the window asked/.test(e.message));
    await failsWith({ from: '2026-03-11' }, { ignore: ['timeFrom'] }, (e) => mismatch(e) && /outside the window/.test(e.message));
    await failsWith({ to: '2026-03-10' }, { ignore: ['timeTo'] }, (e) => mismatch(e) && /outside the window/.test(e.message));
    const empty = await runWith({ from: '2027-01-01' });
    assert.deepEqual(empty.r.filtersChecked.map((e) => e.verdict), ['unverified']);
});

test('filters together are each held to the rows', async () => {
    const { r } = await runWith({ type: 'shelf', status: 'done', from: '2026-03-10', to: '2026-03-11' });
    assert.deepEqual(r.rows.map((x) => x.taskId), ['900004', '900002', '900001']);
    assert.deepEqual(r.filtersChecked.map((e) => [e.filter, e.verdict, e.rows_checked]), [['type', 'verified', 3], ['status', 'verified', 3], ['window', 'verified', 3]]);
    assert.match(r.notes.join(' '), /filtered lists are not the whole history/);
});

test('refusals come before anything is sent: an unknown type, status or date, a window that ends before it starts, an option of the other view', async () => {
    const cases = [
        { type: '999' }, { type: 'nope' }, { status: '9' }, { status: 'x' }, { from: '2026-02-30' }, { from: '2026/03/01' }, { to: 'yesterday' }, { from: '2026-03-11', to: '2026-03-10' },
        { 'no-history': true }, { 'task-id': 'a b' }, { 'task-id': '900005', type: 'shelf' }, { 'task-id': '900005', status: 'done' }, { 'task-id': '900005', from: '2026-03-01' },
        { 'task-id': '900005', to: '2026-03-01' }, { 'task-id': '900005', 'page-size': '10' }, { 'task-id': '900005', all: true }, { 'task-id': '900005', pages: '2' }, { 'task-id': '900005', 'max-pages': '3' },
    ];
    for (const opts of cases) {
        const h = harness(platform());
        await assert.rejects(() => taskCmd.run(opts, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0, `${JSON.stringify(opts)}: nothing may be sent`);
    }
});

test('the window must not end before it starts, said in the command\'s own words, before anything is built', async () => {
    const h = harness(platform());
    await assert.rejects(() => taskCmd.run({ from: '2026-03-11', to: '2026-03-10' }, h.ctx), (e) => usage(e) && /--to is before --from/.test(e.message));
    assert.equal(h.seen.length, 0);
    const same = await runWith({ from: '2026-03-11', to: '2026-03-11' });
    assert.equal(same.r.window.timeTo - same.r.window.timeFrom, 86400000 - 1, 'the same day is a window of one whole day');
});

test('what the result says about being filtered follows the filters actually given: any one of them, or none', async () => {
    const whole = await runWith({});
    assert.ok(whole.r.notes.some((n) => /the whole history of the account, newest first/.test(n)));
    assert.equal(whole.r.notes.some((n) => /filtered lists are not the whole history/.test(n)), false);
    for (const opts of [{ type: 'shelf' }, { status: 'done' }, { from: '2026-03-01' }, { to: '2026-03-31' }]) {
        const { r } = await runWith(opts);
        assert.ok(r.notes.some((n) => /filtered lists are not the whole history/.test(n)), JSON.stringify(opts));
        assert.equal(r.notes.some((n) => /the whole history of the account/.test(n)), false, JSON.stringify(opts));
    }
});

test('the [RAW] warning and the sensitive mark belong to --raw with rows: not to a plain run, and one row is enough', async () => {
    const plain = await runWith({});
    assert.equal(plain.h.notes.some((n) => /\[RAW\]/.test(n)), false);
    assert.equal(plain.out.sensitive, false);
    const emptyRaw = await runWith({ raw: true, type: 'price' });
    assert.equal(emptyRaw.h.notes.some((n) => /\[RAW\]/.test(n)), false, 'no rows, nothing sensitive to warn about');
    const one = await runWith({ raw: true, type: 'delete' });
    assert.equal(one.r.read, 1);
    assert.equal(one.out.sensitive, true, 'one row is enough to make the result sensitive');
    assert.equal(one.h.notes.filter((n) => /\[RAW\]/.test(n)).length, 1);
});

test('a refusal is turned into NOT_FOUND only when it is exactly the platform\'s "no such task" — HTTP 200, code 0, those words — whatever else the error is', () => {
    const platformError = (message, httpStatus = 200) => new XhsError('PLATFORM_ERROR', message, { platformStated: true, responseReceived: true, httpStatus });
    const unknown = platformError('GET https://ark.xiaohongshu.com/api/edith/product/query_task_status answered code 0: [query task] long task is null');
    const e1 = taskCmd.taskReadError(unknown, 'abc');
    assert.deepEqual([e1.code, e1.exitCode], ['NOT_FOUND', 1]);
    assert.notEqual(taskCmd.taskReadError(platformError(unknown.message.replace('[PLATFORM_ERROR] ', ''), 500), 'abc').code, 'NOT_FOUND', 'the same words on HTTP 500 are a failure, not a "no"');
    assert.equal(taskCmd.taskReadError(platformError('GET x answered code 1: [query task] long task is null'), 'abc').code, 'PLATFORM_ERROR', 'another business code');
    assert.equal(taskCmd.taskReadError(platformError('GET x answered code 0: [query task] long task is null, retry'), 'abc').code, 'PLATFORM_ERROR', 'not the exact words');
    // a different error kind that happens to carry the words is not the platform saying it
    const other = new XhsError('OUTCOME_UNKNOWN', 'GET x answered code 0: [query task] long task is null', { httpStatus: 200 });
    assert.equal(taskCmd.taskReadError(other, 'abc'), other);
    const plain = new Error('answered code 0: [query task] long task is null');
    assert.equal(taskCmd.taskReadError(plain, 'abc'), plain, 'not even an XhsError: passed on untouched');
    const bad = platformError('GET x answered code 0: [query task] error: java.lang.IllegalArgumentException: invalid hexadecimal representation of an ObjectId: [0]');
    assert.equal(taskCmd.taskReadError(bad, '0'), bad);
    assert.match(bad.hint, /does not take 0 as a task id/);
    const login = new XhsError('SESSION_EXPIRED', 'invalid hexadecimal representation of an ObjectId', { exitCode: 77 });
    assert.equal(taskCmd.taskReadError(login, 'abc').hint, '', 'a login stop is never re-dressed');
});

test('the filters are held to the rows exactly at their edges: a row at timeFrom and one at timeTo are inside, one millisecond outside either end is not', () => {
    const row = (ms) => ({ createdTs: ms, createdAt: '2026-03-10 00:00:00', type: { code: 10 }, status: { code: 2 } });
    const from = 1_000_000;
    const to = 2_000_000;
    const ok = taskCmd.historyFiltersChecked({ rows: [row(from), row(to), row(from + 1), row(to - 1)], timeFrom: from, timeTo: to, from: '2026-03-10', to: '2026-03-11' });
    assert.deepEqual(ok.map((e) => [e.filter, e.verdict, e.rows_checked]), [['window', 'verified', 4]]);
    for (const [rows, label] of [[[row(from - 1)], 'before'], [[row(to + 1)], 'after'], [[row(from), row(to + 1)], 'one of two after']]) {
        assert.throws(() => taskCmd.historyFiltersChecked({ rows, timeFrom: from, timeTo: to }), (e) => mismatch(e) && /outside the window asked/.test(e.message), label);
    }
    // one end alone
    assert.doesNotThrow(() => taskCmd.historyFiltersChecked({ rows: [row(from)], timeFrom: from }));
    assert.doesNotThrow(() => taskCmd.historyFiltersChecked({ rows: [row(to)], timeTo: to }));
    assert.throws(() => taskCmd.historyFiltersChecked({ rows: [row(from - 1)], timeFrom: from }), mismatch);
    assert.throws(() => taskCmd.historyFiltersChecked({ rows: [row(to + 1)], timeTo: to }), mismatch);
    assert.deepEqual(taskCmd.historyFiltersChecked({ rows: [row(0)] }), [], 'no filter, nothing checked');
});

test('a changed answer stops the run: nothing is returned, whatever the page returned before', async () => {
    await failsWith({}, { history: () => ({ response: { success: true, code: 200 }, total: 1 }) }, mismatch);
    await failsWith({}, { history: (d) => ({ ...d, total: undefined }) }, mismatch);
    await failsWith({}, { history: (d) => ({ ...d, historyTaskInfo: [{ ...d.historyTaskInfo[0], taskId: undefined }] }) }, mismatch);
    const h = await failsWith({}, { config: { response: { success: true } } }, mismatch);
    assert.equal(h.seen.length, 2, 'the list was read, then the config: the failing read is the last request');
});

test('fields nobody has seen are named in the result, and problems of the data keep the read from being called complete', async () => {
    const records = [...RECORDS.slice(0, 2), record(9, { createdMs: D('2026-03-09', '10:00:00'), over: { totalCount: 5 } })];
    const { r } = await runWith({}, { records: records.map((x, i) => (i === 0 ? { ...x, extraField: 1 } : x)) });
    assert.deepEqual(r.otherFields, ['extraField']);
    assert.equal(r.complete, false);
    assert.ok(r.problems.some((p) => /900009: totalCount 5 is not successCount/.test(p)));
    const jumbled = await runWith({}, { history: (d) => ({ ...d, historyTaskInfo: [...d.historyTaskInfo].reverse() }) });
    assert.ok(jumbled.r.problems.some((p) => /not newest first/.test(p)));
    assert.equal(jumbled.r.complete, false);
});

// ════════ the command: one task ════════

test('--task-id: the status is read, then the history is searched in the task\'s own second; the two agree', async () => {
    const { out, r, h } = await runWith({ 'task-id': '900004' });
    assert.deepEqual(sentKeys(h), [`GET ${STATUS}`, `POST ${HISTORY}`]);
    assert.deepEqual(h.seen[0].query, { taskId: '900004' });
    assert.equal(h.seen[0].rawBody, null);
    const t = D('2026-03-11', '15:20:10');
    assert.deepEqual(h.seen[1].body, { pageNo: 1, pageSize: 20, toolsType: [], timeFrom: t, timeTo: t + 999 });
    assert.deepEqual([r.view, r.taskId, r.task.outcome, r.task.counts, r.task.failedFile, r.complete, r.problems], ['status', '900004', 'finished-with-failures', { total: 80, success: 50, failed: 30 }, true, true, []]);
    assert.deepEqual(r.history.record.type, { code: 10, name: '批量上下架', known: true });
    assert.deepEqual(r.history.agrees, { sameTask: true, createdWithinSecond: true, counts: true, failedFile: true, state: true });
    assert.deepEqual([r.history.searched, r.history.tasksInWindow, r.history.window.timeFrom, r.history.window.timeTo, r.history.note], [true, 1, t, t + 999, null]);
    assert.equal(out.sensitive, false);
    const text = JSON.stringify(r);
    for (const v of [...Object.values(MARK), 'user-mark']) assert.equal(text.includes(v), false, `${v} must not be in the result`);
    assert.ok(r.notes.some((n) => /failData is not the whole list: a few failures are listed row by row .*many are ONE summary row/.test(n)));
    assert.ok(r.notes.some((n) => /FINISHED is the end of the task, not its success/.test(n)));
});

test('--no-history is one request; a task time that was not read means no window to look in', async () => {
    const one = await runWith({ 'task-id': '900005', 'no-history': true });
    assert.deepEqual(sentKeys(one.h), [`GET ${STATUS}`]);
    assert.deepEqual(one.r.history, { searched: false, reason: '--no-history' });
    const odd = await runWith({ 'task-id': '900005' }, { tasks: { 900005: { ...TASKS['900005'], createTime: 'Mon Jan 05 09:30:15 UTC 2026' } } });
    assert.deepEqual(sentKeys(odd.h), [`GET ${STATUS}`], 'no window, no second request');
    assert.equal(odd.r.history.searched, false);
    assert.match(odd.r.history.reason, /no window/);
    assert.equal(odd.r.complete, false, 'a time that could not be read is a problem');
});

test('a task with no history record (a kind of task the history does not list) says so; a task that disagrees with its record is reported', async () => {
    const lonely = { ...TASKS['900005'], id: '0123456789abcdef01234567' };
    const a = await runWith({ 'task-id': lonely.id }, { tasks: { [lonely.id]: lonely } });
    assert.equal(a.r.history.record, null);
    assert.equal(a.r.history.agrees, null);
    assert.match(a.r.history.note, /no record of this task in the history/);
    assert.equal(a.r.complete, true, 'no record is not a problem');
    const wrong = taskOf(RECORDS[0], { extra: JSON.stringify({ failCount: 1, successCount: 119, total: 120, failUrl: MARK.link }) });
    const b = await runWith({ 'task-id': '900005' }, { tasks: { 900005: wrong } });
    assert.deepEqual([b.r.history.agrees.counts, b.r.history.agrees.failedFile], [false, false]);
    assert.ok(b.r.problems.some((p) => /disagree on counts/.test(p)));
    assert.ok(b.r.problems.some((p) => /disagree on failedFile/.test(p)));
    assert.equal(b.r.complete, false);
    const many = await runWith({ 'task-id': '900005' }, { history: (d) => ({ ...d, historyTaskInfo: [], total: 3 }) });
    assert.match(many.r.history.note, /3 tasks fall in that second and only 0 were read/);
});

test('a task that is not known: NOT_FOUND with the platform\'s words, from its own answer — HTTP 200 and an inner 500 — and nothing else is asked', async () => {
    const h = harness(platform());
    await assert.rejects(() => taskCmd.run({ 'task-id': '999999' }, h.ctx), (e) => e.code === 'NOT_FOUND' && e.exitCode === 1 && /long task is null/.test(e.message) && /taskId of an asynchronous write/.test(e.hint));
    assert.deepEqual(sentKeys(h), [`GET ${STATUS}`], 'the history is not searched for a task the platform does not know');
});

test('other refusals of the platform stay its own: a bad id keeps the platform\'s words and gets a hint; nothing is guessed', async () => {
    const bad = { response: { success: false, msg: '[query task] error: java.lang.IllegalArgumentException: invalid hexadecimal representation of an ObjectId: [0]', code: 500 } };
    const h = harness(platform({ status: () => bad }));
    await assert.rejects(() => taskCmd.run({ 'task-id': '0' }, h.ctx), (e) => e.code === 'PLATFORM_ERROR' && /invalid hexadecimal representation/.test(e.message) && /does not take 0 as a task id/.test(e.hint));
    const other = harness(platform({ status: () => ({ response: { success: false, msg: 'something else broke', code: 500 } }) }));
    await assert.rejects(() => taskCmd.run({ 'task-id': '900005' }, other.ctx), (e) => e.code === 'PLATFORM_ERROR' && /something else broke/.test(e.message) && !/NOT_FOUND/.test(e.code));
    const lookalike = harness(platform({ status: () => ({ response: { success: false, msg: 'a long task is null somewhere', code: 500 } }) }));
    await assert.rejects(() => taskCmd.run({ 'task-id': '900005' }, lookalike.ctx), (e) => e.code === 'PLATFORM_ERROR', 'only the exact words are "no such task"');
});

test('an answer about another task is a changed answer, not the task asked', async () => {
    await failsWith({ 'task-id': '900005' }, { status: (d) => ({ ...d, task: { ...d.task, id: '900004' } }) }, mismatch);
    await failsWith({ 'task-id': '900005' }, { status: (d) => ({ response: d.response }) }, mismatch);
});

test('--raw on a task: the task as sent, with the failure rows and the link, and the record with the operator\'s identity; marked sensitive', async () => {
    const { out, r, h } = await runWith({ 'task-id': '900004', raw: true });
    assert.equal(out.sensitive, true);
    assert.deepEqual(r.task.raw, TASKS['900004']);
    assert.deepEqual(r.history.record.raw, RECORDS[1]);
    assert.ok(JSON.stringify(r).includes(MARK.link));
    assert.ok(h.notes.some((n) => /\[RAW\]/.test(n) && /operator/.test(n)));
});

test('over --transport http an unsigned refusal (HTTP 406, code -1) is the platform enforcing the XYS signature: the hint says to use the page', async () => {
    const seen = [];
    const ctx = {
        env: {}, note: () => {},
        transportFactory: () => new HttpTransport({
            session, note: () => {},
            send: async (r) => { seen.push(new URL(r.url).pathname); return { statusCode: 406, headers: {}, body: JSON.stringify({ code: -1, success: false }) }; },
        }),
    };
    await assert.rejects(() => taskCmd.run({ 'task-id': '900005', transport: 'http' }, ctx), (e) => e.code === 'PLATFORM_ERROR' && e.httpStatus === 406 && /UNSIGNED request to an endpoint that enforces the XYS signature/.test(e.hint));
    assert.deepEqual(seen, [STATUS]);
    // the same refusal over the page transport gets no such hint (it would not be about signing)
    await assert.rejects(() => taskCmd.run({ 'task-id': '900005' }, ctx), (e) => e.code === 'PLATFORM_ERROR' && !e.hint);
    // and a list refused the same way over http
    await assert.rejects(() => taskCmd.run({ transport: 'http' }, ctx), (e) => e.code === 'PLATFORM_ERROR' && /XYS signature/.test(e.hint));
});

// ════════ only reads go out ════════

test('only reads leave: the history list and the config are registered reads, the status is a GET; the batch writes that create tasks, the exports and the long-task submit are not reads', () => {
    assert.equal(isReadRequest('POST', HISTORY), true);
    assert.equal(isReadRequest('POST', CONFIG), true);
    assert.equal(isReadRequest('GET', STATUS), true);
    for (const p of ['batch_update_availability_v3', 'batch_delete_sku', 'batch_update_stock_and_price', 'batch_update_logistic_and_delivery_v3', 'batch_update_shipping_template_v3', 'batch_set_sale_type',
        'batch_modify_item_by_file', 'batch_update_sku_price_by_file', 'batch_update_stock', 'batch_clear_sku_stock', 'export_stock_details', 'export_stock_log', 'export_products', 'batch_update_item',
        'batch_create_item']) {
        assert.equal(isReadRequest('POST', `/api/edith/product/${p}`), false, p);
    }
    assert.equal(isReadRequest('POST', '/api/edith/long_task/task/submit'), false);
    assert.equal(isReadRequest('POST', '/api/edith/product/query_task_status'), false, 'the status is a GET; a POST to it is not registered');
    assert.equal(isReadRequest('PUT', HISTORY), false);
    assert.equal(isReadRequest('DELETE', HISTORY), false);
    assert.deepEqual(Object.keys(TASK_PATHS), ['history', 'status']);
    for (const f of ['../src/ark/task-history.mjs', '../src/commands/task-history.mjs']) {
        const text = fs.readFileSync(new URL(f, import.meta.url), 'utf8');
        assert.equal(/\bcallPlatform\(|\bwritePlatform\(|\.request\(|\bprobeRead\(|\bfetch\(/.test(text), false, `${f} sends only through readPlatform`);
    }
});

test('the command is registered and its help names the page, the filters and the platform\'s habits', async () => {
    assert.equal(COMMANDS['task-history'], taskCmd);
    const out = [];
    const code = await main(['task-history', '--help'], { stdout: { write: (s) => out.push(s) }, stderr: { write: () => {} }, env: {} });
    assert.equal(code, 0);
    const text = out.join('');
    for (const needle of ['批量操作记录', '--task-id', '--type', '--status', '--from', '--no-history', '--raw', 'SYNC_BATCH_THRESHOLD', '已完成 is the task\'s', 'FINISHED is not success', 'HTTP 406']) assert.ok(text.includes(needle), needle);
    const usageText = [];
    await main(['help'], { stdout: { write: (s) => usageText.push(s) }, stderr: { write: () => {} }, env: {} });
    assert.ok(usageText.join('').includes('task-history'));
    assert.equal(Object.keys(taskCmd.options).includes('execute'), false, 'a read has no --execute');
});
