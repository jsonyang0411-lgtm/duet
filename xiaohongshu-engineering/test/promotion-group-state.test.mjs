// `promotion-group-state` (暂停 / 继续 / 删除 a 单品特价 or 限时抢购, 结束 a 定金预售) against a simulated platform that copies what the page code says (the account has no such activity,
// so no row of these lists has been seen: every row shape here is the page's, with made-up values). What is asserted: the requests the page sends (the long task's wire keys, the DELETE and
// the PUT with their ids in the path), that nothing is sent unless the page's own rules offer the button, what is read before and after, that the long task is followed with reads and
// never submitted twice, every outcome that is not clean, that no continue / bypass flag can be sent, and that none of the seller's other data is in the result.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    ACTIVE_TASK, BUSINESS_TYPE, DELETE_UNVERIFIABLE, FLASH_SALE_STARTED_WORDS, FLASH_STATUS, FLASH_STATUS_NAMES, GROUP_STATUS, GROUP_STATUS_NAMES, LOOKUP_PAGE_SIZE, MAX_LOOKUP_PAGES, PRESALE_STATUS, PRESALE_STATUS_NAMES, STATE_PATHS, STATE_SETTLE,
    actionBody, activeTaskBody, beijingText, checkGroupId, describeRow, extraRefusal, findRowById, followActiveTask, generationOf, groupPath, judgePresaleEnd, judgePromotionGroup,
    movedUnasked, observedFromRow, parsePresaleRow, parsePromotionGroupRow, phaseOf, presaleConfirm, presaleEndPath, presaleLookupQuery, promotionConfirm, promotionGroupLookupQuery,
    lookupFlash, lookupPresale, lookupPromotionGroup, promotionGroupOffers, readCutFlow, readListPage, requestedAfter,
} from '../src/ark/promotion-state.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { assertReadRequest, isReadRequest } from '../src/read-guard.mjs';
import { buildRequest } from '../src/request.mjs';
import { getSite } from '../src/sites.mjs';
import * as cmd from '../src/commands/promotion-group-state.mjs';
import { NOW, harness, mismatch, ok, usage } from './support/http-harness.mjs';

const NOW_S = Math.floor(NOW.getTime() / 1000);
const HOUR = 3600;
const DAY = 86400;
const GID = '7001234567890123';           // made-up ids and names throughout
const OTHER = '7009999999999999';
const TASK = 'TASK-0000000001';
const ACT_NAME = 'ACT-NAME-QX';
const ark = getSite('ark');
const guardRefused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;

/** What a row carries beyond the page's fields: none of it may reach a result. */
const PERSONAL = { create_audit_name: 'OPERATOR-NAME-Z', seller_id: 'SELLER-ID-77', seller_name: 'SHOP-NAME-Q', item_images: ['https://img.example/p-1.png'], item_name: 'ITEM-TITLE-ALPHA', promotion_price: '19.90' };
const BEFORE = { start_time: NOW_S + 2 * HOUR, end_time: NOW_S + 2 * DAY };
const DURING = { start_time: NOW_S - 2 * HOUR, end_time: NOW_S + 2 * DAY };
const AFTER = { start_time: NOW_S - 3 * DAY, end_time: NOW_S - 2 * HOUR };
const single = (over = {}) => ({ id: GID, name: ACT_NAME, status: 1, task_status: 0, create_time: NOW_S - DAY, ...DURING, ...PERSONAL, ...over });
const limited = (over = {}) => single({ business_type: 10, ...over });
const presaleRow = (over = {}) => ({ id: GID, name: ACT_NAME, status: 1, deposit_start_time: NOW_S - HOUR, deposit_end_time: NOW_S + DAY, create_time: NOW_S - DAY, seller_id: 'SELLER-ID-77', ...over });

const SUBMIT = '/api/edith/long_task/task/submit';
const DETAIL = '/api/edith/long_task/task/detail';
const GROUPS = '/api/edith/promotion/groups';
const DISPLAY = '/api/edith/promotion/group/display';
const groupPathOf = (id) => `/api/edith/promotion/group/${id}`;
const endPathOf = (id) => `/api/edith/promotion/group/${id}/active_new`;

/**
 * The simulated platform. `rows` are the 单品特价 / 限时抢购 list (wire keys); `presale` the 定金预售 list.
 * `apply` says what the platform does with a write: 'real' (the row changes), 'none' (answers ok and does nothing). `task` is the long task's detail answer(s): an object, or a list of
 * them read one after the other (the last repeats); `submit` replaces the submit's answer; `lag` is the number of list reads after a write that still show the old rows;
 * `ignoreFilter` makes the list answer everything whatever group_keyword says; `answer` replaces the answer of a DELETE / PUT; `others` pads the list with other activities.
 */
function platform({ rows = [], presale = [], apply = 'real', task, submit, lag = 0, ignoreFilter = false, answer, others = 0, listFails = false } = {}) {
    const st = { rows: rows.map((r) => ({ ...r })), presale: presale.map((r) => ({ ...r })), old: null, oldPresale: null, stale: 0, writes: [], detailReads: 0, listReads: [] };
    const pad = Array.from({ length: others }, (_, i) => single({ id: `70000${String(i).padStart(11, '0')}`, name: `OTHER-${i}` }));       // listed BEFORE the activity asked for
    const taskList = task === undefined ? [{ status: 3, result: { success: true, msg: 'Finished' } }] : [].concat(task);
    const page = (list, q, key) => {
        const per = Number(q.per_page ?? q.page_size ?? 10);
        const no = Number(q.page ?? q.page_no ?? 1);
        return { [key]: list.slice((no - 1) * per, no * per), total: list.length };
    };
    const startedAfter = () => st.writes.length > 0;
    const handler = (r) => {
        if (r.method === 'GET' && r.pathname === GROUPS) {
            st.listReads.push(r.query);
            if (listFails && startedAfter()) return { code: -1, success: false, msg: '[服务端处理失败] list unavailable' };
            const useOld = st.stale > 0 && st.old;
            if (st.stale > 0) st.stale -= 1;
            let list = [...pad, ...(useOld ? st.old : st.rows)];
            if (!ignoreFilter && r.query.group_keyword) list = list.filter((x) => String(x.id) === r.query.group_keyword);
            return ok(page(list, r.query, 'groups'));
        }
        if (r.method === 'GET' && r.pathname === DISPLAY) {
            st.listReads.push(r.query);
            const useOld = st.stale > 0 && st.oldPresale;
            if (st.stale > 0) st.stale -= 1;
            let list = useOld ? st.oldPresale : st.presale;
            list = r.query.status === '2' ? list.filter((x) => x.status === 2) : list.filter((x) => x.status !== 2);
            if (!ignoreFilter && r.query.group_keyword) list = list.filter((x) => String(x.id) === r.query.group_keyword);
            const p = page(list, r.query, 'data_list');
            return ok({ response: { success: true, msg: '', code: 0 }, ...p });
        }
        if (r.method === 'POST' && r.pathname === SUBMIT) {
            st.writes.push({ kind: 'submit', pathname: r.pathname, rawBody: r.rawBody, body: r.body, headers: r.headers });
            if (submit) return submit;
            st.old = st.rows.map((x) => ({ ...x }));
            st.stale = lag;
            const row = st.rows.find((x) => String(x.id) === String(r.body.input.extra.group_id));
            if (row && apply === 'real') row.status = r.body.input.extra.active === 'offline' ? 2 : (row.start_time > NOW_S ? 0 : 1);
            return ok({ task_id: TASK });
        }
        if (r.method === 'GET' && r.pathname === DETAIL) {
            const answerOf = taskList[Math.min(st.detailReads, taskList.length - 1)];
            st.detailReads += 1;
            return ok({ task: { id: r.query.task_id, ...answerOf } });
        }
        if (r.method === 'DELETE' && r.pathname.startsWith('/api/edith/promotion/group/')) {
            st.writes.push({ kind: 'delete', pathname: r.pathname, rawBody: r.rawBody, search: r.search, headers: r.headers });
            if (answer) return answer;
            st.old = st.rows.map((x) => ({ ...x }));
            st.stale = lag;
            if (apply === 'real') st.rows = st.rows.filter((x) => `/api/edith/promotion/group/${x.id}` !== r.pathname);
            return ok({});
        }
        if (r.method === 'PUT' && r.pathname.endsWith('/active_new')) {
            st.writes.push({ kind: 'end', pathname: r.pathname, rawBody: r.rawBody, body: r.body, headers: r.headers });
            if (answer) return answer;
            st.oldPresale = st.presale.map((x) => ({ ...x }));
            st.stale = lag;
            if (apply === 'real') for (const x of st.presale) if (endPathOf(x.id) === r.pathname) x.status = 2;
            return ok({});
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}

async function run(opts, cfg = {}, ctxOver = {}) {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run({ 'group-id': GID, ...opts }, { ...h.ctx, ...ctxOver });
    return { out, r: out.result, it: out.result.items?.[0], h, st: p.st };
}
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/', '')}`);
const headerOf = (entry, name) => Object.entries(entry.headers).find(([k]) => k.toLowerCase() === name)?.[1];
const LIST = `GET promotion/groups`;
const SUBMIT_SEQ = 'POST long_task/task/submit';
const DETAIL_SEQ = 'GET long_task/task/detail';

// ════════ the pure parts ════════

test('checkGroupId: the activity\'s id as the list shows it — letters, digits, - and _, at least one digit; a word, a path or a space is not one', () => {
    for (const good of ['7001234567890123', ' 65f0c0ffee0123456789abcd ', 'A1_b-2']) assert.equal(checkGroupId(good), good.trim());
    for (const bad of ['', '   ', 'display', 'groups', 'a/b1', '12 34', 'x'.repeat(65), '%2e%2e1', '1;rm', '１２３', undefined, null]) {
        assert.throws(() => checkGroupId(bad), (e) => usage(e) && /--group-id must be the activity's id/.test(e.message), String(bad));
    }
    assert.throws(() => checkGroupId('display', 'the group id'), (e) => usage(e) && /the group id must be/.test(e.message));
    for (const notText of [7001234567, 0, true, {}, []]) assert.throws(() => checkGroupId(notText), usage, JSON.stringify(notText));
    assert.equal(groupPath(GID), `edith:/promotion/group/${GID}`);
    assert.equal(presaleEndPath(GID), `edith:/promotion/group/${GID}/active_new`);
    assert.throws(() => groupPath('display'), usage);
});

test('the page\'s constants, as read from its modules (57840, 67182, 21201): statuses, names, the business types, the lookup\'s size and the settle', () => {
    assert.deepEqual({ ...GROUP_STATUS }, { NOT_STARTED: 0, PROCESSING: 1, PAUSED: 2, ENDED: 3 });
    assert.deepEqual({ ...GROUP_STATUS_NAMES }, { 0: '未开始', 1: '进行中', 2: '已暂停', 3: '已结束' });
    assert.deepEqual({ ...FLASH_STATUS }, { PENDING: 0, PROCESS: 1, PAUSE: 2, END: 3 });
    assert.deepEqual({ ...FLASH_STATUS_NAMES }, { 0: '未开始', 1: '进行中', 2: '已暂停', 3: '已结束' });
    assert.deepEqual({ ...PRESALE_STATUS }, { NOT_START: 0, IN_PROGRESS: 1, END: 2 });
    assert.deepEqual({ ...PRESALE_STATUS_NAMES }, { 0: '未开始', 1: '进行中', 2: '已结束' });
    assert.deepEqual({ ...BUSINESS_TYPE }, { FLASH_SALE_END_TIME: 10, SINGLE_ITEM_SPECIAL_PRICE: -1 });
    assert.deepEqual([LOOKUP_PAGE_SIZE, MAX_LOOKUP_PAGES, STATE_SETTLE.attempts, STATE_SETTLE.delayMs], [10, 30, 3, 2000]);
    assert.equal(FLASH_SALE_STARTED_WORDS, '限时抢购活动开始后不能暂停、删除、修改活动时间');
});

test('the lookups are the page\'s own list requests, key order and all: 单品特价 with 活动搜索, 定金预售 in its two tabs', () => {
    assert.deepEqual(Object.entries(promotionGroupLookupQuery({ id: GID, page: 2 })), [
        ['page', 2], ['per_page', 10], ['sku_keyword', ''], ['target_query_type', 1], ['group_keyword', GID], ['sort', '_id'], ['new_promotion', true], ['promotion_type', 100],
    ]);
    assert.deepEqual(Object.entries(presaleLookupQuery({ id: GID, tab: 'active', page: 1 })), [
        ['group_keyword', GID], ['tool_code', 'presale'], ['active', true], ['valid', true], ['page_no', 1], ['page_size', 10],
    ]);
    assert.deepEqual(Object.entries(presaleLookupQuery({ id: GID, tab: 'ended', page: 3 })), [['group_keyword', GID], ['tool_code', 'presale'], ['status', 2], ['page_no', 3], ['page_size', 10]]);
    assert.throws(() => presaleLookupQuery({ id: GID, tab: 'all', page: 1 }), usage);
    assert.throws(() => promotionGroupLookupQuery({ id: 'display', page: 1 }), usage);
    assert.equal(LOOKUP_PAGE_SIZE, 10);
    assert.deepEqual(STATE_PATHS, { groups: 'edith:/promotion/groups', presaleList: 'edith:/promotion/group/display', flashGroups: 'edith:/live-flash/group', cutFlow: 'edith:/live-flash/cut_flow' });
});

test('the long task\'s body: the page\'s envelope, the keys the way the request layer sends them, the id as the row has it (text or number); nothing else can be put in it', () => {
    const body = activeTaskBody({ id: GID, active: 'offline' });
    assert.deepEqual(body, { task_name: 'promotion_active_group', module_name: 'jpromotion-service-longtask', input: { extra: { group_id: GID, active: 'offline' } }, subsystem_alias: 'ark' });
    assert.deepEqual(Object.keys(body), ['task_name', 'module_name', 'input', 'subsystem_alias']);
    assert.deepEqual(Object.keys(body.input.extra), ['group_id', 'active']);
    assert.deepEqual(ACTIVE_TASK, { taskName: 'promotion_active_group', moduleName: 'jpromotion-service-longtask' });
    assert.strictEqual(activeTaskBody({ id: 7001234567, active: 'online' }).input.extra.group_id, 7001234567, 'a numeric id stays a number');
    assert.strictEqual(activeTaskBody({ id: 1, active: 'online' }).input.extra.group_id, 1, 'the smallest id');
    for (const bad of [{ id: 'display', active: 'offline' }, { id: '', active: 'offline' }, { id: GID, active: 'pause' }, { id: GID, active: 'ONLINE' }, { id: 0, active: 'online' }, { id: 1.5, active: 'online' }, { id: { a: 1 }, active: 'online' }]) {
        assert.throws(() => activeTaskBody(bad), usage, JSON.stringify(bad));
    }
    assert.deepEqual(actionBody('offline'), { action: 'offline' });
    assert.deepEqual(actionBody('online'), { action: 'online' });
    assert.throws(() => actionBody('pause'), usage);
});

test('parsePromotionGroupRow: the fields the page\'s row buttons read; businessType 10 is 限时抢购, -1 or absent (the page\'s default, said so) is 单品特价; the seller\'s other data is not carried', () => {
    const a = parsePromotionGroupRow(single());
    assert.deepEqual([a.kind, a.id, a.idText, a.status, a.statusName, a.businessType, a.businessTypeFrom, a.businessLabel, a.taskRunning, a.name], ['promotion-group', GID, GID, 1, '进行中', 'single', 'absent', '单品特价', false, ACT_NAME]);
    assert.equal(parsePromotionGroupRow(single({ business_type: -1 })).businessTypeFrom, 'row');
    const l = parsePromotionGroupRow(limited({ status: 2 }));
    assert.deepEqual([l.businessType, l.businessLabel, l.statusName, l.businessTypeFrom], ['flash-sale-end-time', '限时抢购', '已暂停', 'row']);
    assert.equal(parsePromotionGroupRow(single({ task_status: 1 })).taskRunning, true);
    for (const v of [0, null, 2]) assert.equal(parsePromotionGroupRow(single({ task_status: v })).taskRunning, false, String(v));
    const noTask = single();
    delete noTask.task_status;
    assert.equal(parsePromotionGroupRow(noTask).taskRunning, false);
    // the smallest id, and the edges of "a unix time in seconds"
    assert.equal(parsePromotionGroupRow(single({ id: 1 })).id, 1);
    assert.equal(parsePromotionGroupRow(single({ start_time: 1_000_000_000 })).startTime, 1_000_000_000);
    assert.equal(parsePromotionGroupRow(single({ end_time: 99_999_999_999 })).endTime, 99_999_999_999);
    // camelCase keys (the page's client camelCases the answer) read the same
    assert.equal(parsePromotionGroupRow({ id: GID, status: 0, businessType: 10, taskStatus: 1, startTime: NOW_S, endTime: NOW_S + 5 }).businessType, 'flash-sale-end-time');
    const text = JSON.stringify(a);
    for (const v of Object.values(PERSONAL).flat()) assert.equal(text.includes(String(v)), false, String(v));
    assert.equal(Object.hasOwn(a, 'createAuditName'), false);
});

test('parsePromotionGroupRow is strict about what the buttons stand on: id, status 0-3, businessType, whole-second times, taskStatus — a changed shape is SCHEMA_MISMATCH, nothing is guessed', () => {
    const cases = [
        [{ ...single(), id: undefined }, 'no id'], [single({ id: '' }), 'empty id'], [single({ id: 'display' }), 'an id with no digit'], [single({ id: 12.5 }), 'a fractional id'], [single({ id: 0 }), 'a zero id'],
        [single({ status: 4 }), 'status 4'], [single({ status: '1' }), 'a text status'], [single({ status: null }), 'no status'], [single({ status: 1.5 }), 'a fractional status'], [single({ status: -1 }), 'status -1'],
        [single({ business_type: 0 }), 'businessType 0'], [single({ business_type: null }), 'businessType null'], [single({ business_type: 7 }), 'businessType 7'], [single({ business_type: '10' }), 'a text businessType'],
        [single({ start_time: NOW_S * 1000 }), 'a start in milliseconds'], [single({ end_time: NOW_S * 1000 }), 'an end in milliseconds'], [single({ start_time: undefined }), 'no start'],
        [single({ end_time: '1790000000' }), 'a text end'], [single({ start_time: 999_999_999 }), 'a start before 2001'], [single({ end_time: 100_000_000_000 }), 'an end of 12 digits'],
        [single({ task_status: 'x' }), 'a text taskStatus'], [single({ task_status: 1.5 }), 'a fractional taskStatus'],
        ['nope', 'a row that is text'], [[1], 'a row that is a list'], [null, 'a row that is null'],
    ];
    for (const [row, why] of cases) assert.throws(() => parsePromotionGroupRow(row), mismatch, why);
});

test('phaseOf compares the way the page does: strictly, so the two boundary seconds are neither before nor during nor after', () => {
    const r = { startTime: 1000, endTime: 2000 };
    assert.deepEqual([999, 1000, 1001, 1999, 2000, 2001].map((n) => phaseOf(r, n)), ['before', 'edge', 'during', 'during', 'edge', 'after']);
});

test('judgePromotionGroup — 单品特价: 暂停 / 继续 / 删除 exactly where the page offers them (ew), and the opposite state is NO_CHANGE', () => {
    const j = (over, action, window = DURING) => judgePromotionGroup(parsePromotionGroupRow(single({ ...window, ...over })), action, NOW_S);
    // running, not paused
    assert.deepEqual([j({}, 'pause').go, j({}, 'continue').atDesired, j({}, 'delete').go], [true, true, true]);
    assert.match(j({}, 'continue').why, /not paused \(进行中\)/);
    // not started
    assert.deepEqual([j({ status: 0 }, 'pause', BEFORE).go, j({ status: 0 }, 'continue', BEFORE).atDesired, j({ status: 0 }, 'delete', BEFORE).go], [true, true, true]);
    // paused (a paused single can be continued whether its window has begun or not)
    for (const w of [BEFORE, DURING]) assert.deepEqual([j({ status: 2 }, 'continue', w).go, j({ status: 2 }, 'pause', w).atDesired, j({ status: 2 }, 'delete', w).go], [true, true, true]);
    assert.match(j({ status: 2 }, 'pause').why, /already 已暂停/);
    // ended by the clock: only 删除 (the page: 查看 / 复制 / 删除)
    const ended = (action, status = 3) => j({ status }, action, AFTER);
    assert.equal(ended('delete').go, true);
    for (const action of ['pause', 'continue']) {
        assert.equal(ended(action).code, 'ended', action);
        assert.match(ended(action).conflict, /end time has passed|已结束/, action);
        assert.equal(ended(action, 2).code, 'ended', `${action} of a paused row whose window is over`);
        assert.equal(ended(action, 1).code, 'ended', `${action} when the platform lags and still says 进行中`);
    }
    // the platform says 已结束 although the clock is inside the window: pause / continue are not offered, 删除 is (the page offers it for every phase of a 单品特价)
    assert.equal(j({ status: 3 }, 'pause').code, 'ended');
    assert.equal(j({ status: 3 }, 'continue').code, 'ended');
    assert.equal(j({ status: 3 }, 'delete').go, true);
    // the words name the action that was asked
    assert.match(j({ status: 3 }, 'pause').conflict, /已结束: 暂停 does not apply/);
    assert.match(j({ status: 3 }, 'continue').conflict, /已结束: 继续 does not apply/);
    assert.match(ended('pause', 1).conflict, /no 暂停$/);
    assert.match(ended('continue', 1).conflict, /no 继续$/);
});

test('judgePromotionGroup — 限时抢购: only before it starts; once running there is no 暂停, 继续 or 删除 (the page\'s words), whatever its pause state; ended: 删除 only', () => {
    const j = (over, action, window = DURING) => judgePromotionGroup(parsePromotionGroupRow(limited({ ...window, ...over })), action, NOW_S);
    // before the start
    assert.deepEqual([j({ status: 0 }, 'pause', BEFORE).go, j({ status: 0 }, 'continue', BEFORE).atDesired, j({ status: 0 }, 'delete', BEFORE).go], [true, true, true]);
    assert.deepEqual([j({ status: 2 }, 'continue', BEFORE).go, j({ status: 2 }, 'pause', BEFORE).atDesired, j({ status: 2 }, 'delete', BEFORE).go], [true, true, true]);
    // running: nothing but the page's words
    for (const status of [1, 2]) {
        for (const action of ['pause', 'delete']) {
            const x = j({ status }, action, DURING);
            if (action === 'pause' && status === 2) { assert.equal(x.atDesired, true, 'paused already: nothing to pause'); continue; }
            assert.equal(x.code, 'limited-time-started', `${action} ${status}`);
            assert.ok(x.conflict.includes(FLASH_SALE_STARTED_WORDS), x.conflict);
        }
    }
    assert.equal(j({ status: 2 }, 'continue', DURING).code, 'limited-time-started', 'a paused 限时抢购 that has started cannot be continued');
    assert.equal(j({ status: 1 }, 'continue', DURING).atDesired, true, 'a running one is not paused: nothing to continue');
    // the platform lists it 进行中 although the clock says it has not begun (a skewed clock): treated as running
    for (const action of ['pause', 'delete']) {
        const x = j({ status: 1 }, action, BEFORE);
        assert.equal(x.code, 'limited-time-started', action);
        assert.match(x.conflict, /the platform lists it 进行中/);
    }
    // ended
    assert.equal(j({ status: 3 }, 'delete', AFTER).go, true);
    assert.equal(j({ status: 3 }, 'pause', AFTER).code, 'ended');
    assert.equal(j({ status: 2 }, 'continue', AFTER).code, 'ended');
});

test('judgePromotionGroup: a task running on the group (校验中) and the boundary second give no button at all; bad input is a usage error', () => {
    for (const action of ['pause', 'continue', 'delete']) {
        const t = judgePromotionGroup(parsePromotionGroupRow(single({ task_status: 1 })), action, NOW_S);
        assert.equal(t.code, 'task-running', action);
        assert.match(t.conflict, /校验中/);
        const e = judgePromotionGroup(parsePromotionGroupRow(single({ start_time: NOW_S })), action, NOW_S);
        assert.equal(e.code, 'edge', action);
        const e2 = judgePromotionGroup(parsePromotionGroupRow(single({ end_time: NOW_S })), action, NOW_S);
        assert.equal(e2.code, 'edge', action);
    }
    const row = parsePromotionGroupRow(single());
    assert.throws(() => judgePromotionGroup(row, 'end', NOW_S), usage);
    assert.throws(() => judgePromotionGroup(row, 'pause', 1.5), usage);
    assert.throws(() => judgePromotionGroup(row, 'pause', 'now'), usage);
});

test('promotionGroupOffers lists what the page would show now, among 暂停 / 继续 / 删除', () => {
    const o = (row) => promotionGroupOffers(parsePromotionGroupRow(row), NOW_S);
    assert.deepEqual(o(single()), ['pause', 'delete']);
    assert.deepEqual(o(single({ status: 2 })), ['continue', 'delete']);
    assert.deepEqual(o(single({ ...AFTER, status: 3 })), ['delete']);
    assert.deepEqual(o(limited({ status: 1 })), []);
    assert.deepEqual(o(limited({ ...BEFORE, status: 0 })), ['pause', 'delete']);
    assert.deepEqual(o(single({ task_status: 1 })), []);
});

test('定金预售: the row (status 0-2, JSON text allowed as the page\'s helper does), 结束 for 未开始 and 进行中 only, and the confirm text that depends on the status', () => {
    const r = parsePresaleRow(presaleRow({ status: 0 }));
    assert.deepEqual([r.kind, r.id, r.status, r.statusName, r.name], ['presale', GID, 0, '未开始', ACT_NAME]);
    assert.equal(parsePresaleRow(JSON.stringify(presaleRow({ status: 1 }))).statusName, '进行中', 'a row that is JSON text');
    assert.equal(parsePresaleRow({ id: GID, status: 2, groupName: 'G-NAME-1' }).name, 'G-NAME-1');
    for (const bad of [presaleRow({ status: 3 }), presaleRow({ status: '1' }), presaleRow({ id: '' }), 'not json', [1], presaleRow({ status: null })]) assert.throws(() => parsePresaleRow(bad), mismatch, JSON.stringify(bad));
    assert.throws(() => parsePresaleRow('not json'), (e) => mismatch(e) && /a row is text that is not JSON/.test(e.message));
    assert.throws(() => parsePresaleRow('[1]'), (e) => mismatch(e) && /a row is not an object/.test(e.message));
    assert.throws(() => parsePromotionGroupRow(JSON.stringify(single())), (e) => mismatch(e) && /a row is not an object/.test(e.message), 'JSON text is a row only where the page reads it as one (the 定金预售 list)');
    assert.equal(judgePresaleEnd(parsePresaleRow(presaleRow({ status: 0 }))).go, true);
    assert.equal(judgePresaleEnd(parsePresaleRow(presaleRow({ status: 1 }))).go, true);
    assert.match(judgePresaleEnd(parsePresaleRow(presaleRow({ status: 2 }))).why, /already 已结束/);
    assert.deepEqual(presaleConfirm(1, ACT_NAME), { title: '确定结束活动吗？', text: `结束后已付定金的商品仍需履行定金预售承诺；确定结束${ACT_NAME}吗？`, nameKnown: true });
    assert.deepEqual(presaleConfirm(0, ACT_NAME).text, `确认结束${ACT_NAME}吗？`);
    assert.deepEqual(presaleConfirm(1, null), { title: '确定结束活动吗？', text: '结束后已付定金的商品仍需履行定金预售承诺；确定结束该活动吗？', nameKnown: false });
});

test('the page\'s confirm texts, word for word; the name is open until the row has been read', () => {
    assert.deepEqual(promotionConfirm('pause', ACT_NAME), { title: '提示', text: `确定要暂停促销活动：${ACT_NAME}吗？`, nameKnown: true });
    assert.equal(promotionConfirm('continue', ACT_NAME).text, `确定要继续促销活动：${ACT_NAME}吗？`);
    assert.equal(promotionConfirm('delete', ACT_NAME).text, `确定要删除促销活动：${ACT_NAME}吗？`);
    assert.deepEqual(promotionConfirm('delete', null), { title: '提示', text: '确定要删除促销活动：<活动名称>吗？', nameKnown: false });
    assert.throws(() => promotionConfirm('end', 'x'), usage);
});

test('readListPage: a missing list is empty only next to a total of 0; the total must be usable; rows come out camelCased like the page\'s client does', () => {
    assert.deepEqual(readListPage({ groups: [], total: 0 }, { listKey: 'groups', name: 'x' }), { rows: [], total: 0 });
    assert.deepEqual(readListPage({ total: 0 }, { listKey: 'groups', name: 'x' }), { rows: [], total: 0 });
    assert.deepEqual(readListPage({ data_list: [{ business_type: 10 }], total: '1' }, { listKey: 'dataList', name: 'x' }), { rows: [{ businessType: 10 }], total: 1 });
    for (const [data, why] of [
        [undefined, 'no data'], [[], 'a list for data'], [{ groups: [] }, 'no total'], [{ groups: [], total: -1 }, 'a negative total'], [{ groups: [], total: 'many' }, 'a text total'],
        [{ total: 3 }, 'no list next to a total'], [{ groups: {}, total: 0 }, 'a list that is an object'], [{ groups: 'x', total: 1 }, 'a list that is text'],
    ]) assert.throws(() => readListPage(data, { listKey: 'groups', name: 'x' }), mismatch, why);
});

test('findRowById holds every row to the id: a platform that ignored the filter is paged through; not found is only an answer when the list was read whole', async () => {
    const make = (n, prefix = 'X') => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${String(i).padStart(4, '0')}1` }));
    const reader = (rows) => async (page) => ({ rows: rows.slice((page - 1) * 10, page * 10), total: rows.length });
    // on the second page, the filter ignored
    const rows = [...make(12), { id: GID, status: 1 }, ...make(3, 'Y')];
    const found = await findRowById({ readPage: reader(rows), id: GID, name: 'x' });
    assert.deepEqual([found.row.id, found.complete, found.pages], [GID, true, 2]);
    // never there, the whole list read
    const none = await findRowById({ readPage: reader(make(25)), id: GID, name: 'x' });
    assert.deepEqual([none.row, none.complete, none.scanned, none.total, none.pages], [null, true, 25, 25, 3]);
    // empty list
    assert.deepEqual((await findRowById({ readPage: reader([]), id: GID, name: 'x' })).complete, true);
    // the cap: a list longer than the lookup reads is not an answer
    const capped = await findRowById({ readPage: async (page) => ({ rows: make(10, `P${page}`), total: 100000 }), id: GID, name: 'x', maxPages: 3 });
    assert.deepEqual([capped.row, capped.complete, capped.scanned, capped.pages], [null, false, 30, 3]);
    assert.equal(MAX_LOOKUP_PAGES, 30);
    // a short page that is followed by more rows is read on (the total says there are more); a list that runs dry before its own total is not an answer
    const shortPages = [[{ id: 'A00001' }, { id: 'A00002' }, { id: 'A00003' }], [{ id: GID }]];
    const more = await findRowById({ readPage: async (page) => ({ rows: shortPages[page - 1] ?? [], total: 4 }), id: GID, name: 'x' });
    assert.deepEqual([more.row.id, more.complete, more.pages, more.scanned], [GID, true, 2, 4]);
    const dry = await findRowById({ readPage: async (page) => ({ rows: page === 1 ? [{ id: 'A00001' }] : [], total: 5 }), id: GID, name: 'x' });
    assert.deepEqual([dry.row, dry.complete, dry.dry, dry.scanned, dry.total, dry.pages], [null, false, true, 1, 5, 2]);
    assert.equal(capped.dry, undefined, 'the cap is not the list running dry');
    // an id on the first page stops the read there
    let reads = 0;
    await findRowById({ readPage: async (page) => { reads += 1; return { rows: [{ id: GID }], total: 99 }; }, id: GID, name: 'x' });
    assert.equal(reads, 1);
    // two rows with the id, and a row that cannot be matched, are a changed answer
    await assert.rejects(() => findRowById({ readPage: async () => ({ rows: [{ id: GID }, { id: GID }], total: 2 }), id: GID, name: 'x' }), (e) => mismatch(e) && /2 rows have the id/.test(e.message));
    await assert.rejects(() => findRowById({ readPage: async () => ({ rows: [{ name: 'no id' }], total: 1 }), id: GID, name: 'x' }), (e) => mismatch(e) && /has no id/.test(e.message));
    await assert.rejects(() => findRowById({ readPage: async () => ({ rows: [{ id: { a: 1 } }], total: 1 }), id: GID, name: 'x' }), mismatch);
    // a numeric id matches its text; rows that are JSON text are read where the page does that
    assert.equal((await findRowById({ readPage: async () => ({ rows: [{ id: 7001234567 }], total: 1 }), id: '7001234567', name: 'x' })).row.id, 7001234567);
    assert.equal((await findRowById({ readPage: async () => ({ rows: [JSON.stringify({ id: GID, status: 1 })], total: 1 }), id: GID, name: 'x', textRows: true })).row.status, 1);
    await assert.rejects(() => findRowById({ readPage: async () => ({ rows: [JSON.stringify({ id: GID })], total: 1 }), id: GID, name: 'x' }), mismatch);
});

test('the read-back: what is requested and what is observed per action; the window of a group is watched; a delete never has more than "the row is gone"', () => {
    assert.deepEqual(requestedAfter('promotion-group', 'pause'), { paused: true, ended: false });
    assert.deepEqual(requestedAfter('promotion-group', 'continue'), { paused: false, ended: false });
    assert.deepEqual(requestedAfter('promotion-group', 'delete'), { listed: false });
    assert.deepEqual(requestedAfter('presale', 'end'), { ended: true });
    const row = (status) => ({ kind: 'promotion-group', status });
    assert.deepEqual(observedFromRow(row(2), 'promotion-group', 'pause'), { paused: true, ended: false });
    assert.deepEqual(observedFromRow(row(3), 'promotion-group', 'continue'), { paused: false, ended: true });
    assert.deepEqual(observedFromRow(null, 'promotion-group', 'pause'), {}, 'a row that is not there says nothing about its state');
    assert.deepEqual(observedFromRow(null, 'promotion-group', 'delete'), { listed: false });
    assert.deepEqual(observedFromRow(row(1), 'promotion-group', 'delete'), { listed: true });
    assert.deepEqual(observedFromRow({ kind: 'presale', status: 2 }, 'presale', 'end'), { ended: true });
    assert.deepEqual(observedFromRow({ kind: 'presale', status: 1 }, 'presale', 'end'), { ended: false });
    const a = { kind: 'promotion-group', startTime: 10, endTime: 20 };
    assert.deepEqual(movedUnasked(a, { ...a }), []);
    assert.deepEqual(movedUnasked(a, { ...a, endTime: 21 }), ['endTime']);
    assert.deepEqual(movedUnasked(a, null), []);
    assert.equal(DELETE_UNVERIFIABLE[0].field, 'deleted');
    assert.match(DELETE_UNVERIFIABLE[0].reason, /no 已删除 view/);
});

test('generationOf, readCutFlow and describeRow', () => {
    assert.equal(readCutFlow({ hit: true }, 'FlashV3'), true);
    for (const bad of [undefined, {}, { hit: 'true' }, { hit: 1 }, [], null]) assert.throws(() => readCutFlow(bad, 'FlashV3'), mismatch, JSON.stringify(bad));
    assert.equal(generationOf({ v3: true, flash: null }), 'v3');
    assert.equal(generationOf({ v3: false, flash: true }), 'classic');
    assert.equal(generationOf({ v3: false, flash: false }), 'legacy');
    for (const bad of [{ v3: false, flash: null }, { v3: null, flash: true }, { flash: true }]) assert.throws(() => generationOf(bad), mismatch);
    assert.equal(beijingText(NOW_S), '2026-10-08 14:35:50');
    const d = describeRow(parsePromotionGroupRow(single()), NOW_S);
    assert.deepEqual(Object.keys(d), ['kind', 'id', 'status', 'statusName', 'label', 'businessTypeFrom', 'taskRunning', 'startTime', 'startAt', 'endTime', 'endAt', 'phase']);
    assert.equal(d.phase, 'during');
    assert.equal(describeRow(null, NOW_S), null);
    assert.deepEqual(describeRow(parsePresaleRow(presaleRow()), NOW_S), { kind: 'presale', id: GID, status: 1, statusName: '进行中' });
});

test('the lookups of a presale and a 直播间秒杀 read their tabs in order and add up what they read; the first tab with the row decides where it was found', async () => {
    const make = (byTab) => async (path, spec) => {
        const q = spec.query;
        const tab = path === STATE_PATHS.presaleList ? (q.status === 2 ? 'ended' : 'active') : (q.status === 3 ? 'ended' : 'active');
        const rows = byTab[tab] ?? [];
        const key = path === STATE_PATHS.presaleList ? 'data_list' : 'groups';
        return { data: { [key]: rows, total: rows.length } };
    };
    const gone = await lookupPresale({ read: make({ active: [{ id: 'P00001', status: 1 }, { id: 'P00002', status: 0 }], ended: [{ id: 'P00003', status: 2 }] }), id: GID });
    assert.deepEqual([gone.row, gone.tab, gone.scanned, gone.total, gone.pages, gone.complete, gone.dry], [null, null, 3, 3, 2, true, false]);
    const inEnded = await lookupPresale({ read: make({ active: [{ id: 'P00001', status: 1 }], ended: [{ id: GID, status: 2 }, { id: 'P00003', status: 2 }] }), id: GID });
    assert.deepEqual([inEnded.row.status, inEnded.tab, inEnded.scanned, inEnded.total, inEnded.pages], [2, 'ended', 3, 3, 2]);
    const inActive = await lookupPresale({ read: make({ active: [{ id: GID, status: 1 }], ended: [{ id: 'P00003', status: 2 }] }), id: GID });
    assert.deepEqual([inActive.tab, inActive.pages, inActive.scanned], ['active', 1, 1], 'the second tab is not read once the row is found');
    const flashGone = await lookupFlash({ read: make({ active: [{ id: 'F00001', status: 1 }], ended: [{ id: 'F00002', status: 3 }, { id: 'F00003', status: 3 }] }), id: GID, generation: 'v3' });
    assert.deepEqual([flashGone.row, flashGone.scanned, flashGone.total, flashGone.pages, flashGone.complete], [null, 3, 3, 2, true]);
    const single1 = await lookupPromotionGroup({ read: async () => ({ data: { groups: [single()], total: 1 } }), id: GID });
    assert.deepEqual([single1.row.idText, single1.tab, single1.scanned, single1.total, single1.pages], [GID, 'all', 1, 1, 1]);
    const dry = await lookupPresale({ read: async () => ({ data: { data_list: [], total: 3 } }), id: GID });
    assert.deepEqual([dry.row, dry.complete, dry.dry], [null, false, true], 'a list that runs dry stops the lookup: the second tab is not asked');
});

// ════════ following the long task ════════

const reader = (answers) => {
    const seen = [];
    let n = 0;
    return { seen, read: async (path, spec) => { seen.push([path, spec.query.task_id, spec.headers]); const a = answers[Math.min(n, answers.length - 1)]; n += 1; if (a instanceof Error) throw a; return { data: a }; } };
};
const done = (result, task = {}) => ({ task: { status: 3, result, ...task } });

test('followActiveTask: the task id from the submit, a read each second until it ends; finished well → nothing to say; finished unsuccessfully, timed out, errored → refused; never a second submit', async () => {
    const sleeps = [];
    const r1 = reader([{ task: { status: 0 } }, { task: { status: 1 } }, done({ success: true, msg: 'Finished' })]);
    const ok1 = await followActiveTask({ read: r1.read, submitData: { task_id: TASK }, sleep: async (ms) => { sleeps.push(ms); } });
    assert.deepEqual([ok1.refused, ok1.notes, ok1.taskId, ok1.task.state, ok1.task.polls], [null, [], TASK, 'finished', 3]);
    assert.deepEqual(sleeps, [1000, 1000]);
    assert.deepEqual(r1.seen[0], ['/api/edith/long_task/task/detail', TASK, [['x-subsystem', 'ark']]]);
    const no = await followActiveTask({ read: reader([done({ success: false, msg: '活动已结束' })]).read, submitData: { task_id: TASK } });
    assert.match(no.refused, /finished unsuccessfully: 活动已结束/);
    assert.match((await followActiveTask({ read: reader([{ task: { status: 4 } }]).read, submitData: { task_id: TASK } })).refused, /timed out/);
    assert.match((await followActiveTask({ read: reader([{ task: { status: 5, result: { success: false, msg: 'x' } } }]).read, submitData: { task_id: TASK } })).refused, /failed: x/);
    // the legacy front end's own word: extra_json {success: false} is a refusal even when result.success is true
    const extra = await followActiveTask({ read: reader([done({ success: true, msg: 'Finished', extra_json: '{"success":false,"msg":"促销已被删除"}' })]).read, submitData: { task_id: TASK } });
    assert.match(extra.refused, /the task's own result says it failed: 促销已被删除/);
    assert.equal(extraRefusal({ extra: { success: true } }), null);
    assert.equal(extraRefusal({ extra: null }), null);
    assert.equal(extraRefusal({ extra: { success: false } }), 'the task\'s own result says it failed');
});

test('followActiveTask: a task that cannot be followed is a note, not a throw (the write has been sent); a task still running at the cap is a note; a login stop is rethrown', async () => {
    const noId = await followActiveTask({ read: reader([]).read, submitData: {} });
    assert.equal(noId.refused, null);
    assert.match(noId.notes[0], /could not be followed \(the submit answer carries no task id\)/);
    assert.equal((await followActiveTask({ read: reader([]).read, submitData: undefined })).taskId, null);
    const platformErr = Object.assign(new Error('[PLATFORM_ERROR] GET /api/edith/long_task/task/detail answered code 1001: ok'), { code: 'PLATFORM_ERROR' });
    const lost = await followActiveTask({ read: reader([platformErr]).read, submitData: { task_id: TASK } });
    assert.match(lost.notes[0], /the long task TASK-0000000001 could not be followed/);
    const shape = await followActiveTask({ read: reader([{ task: { status: 3 } }]).read, submitData: { task_id: TASK } });
    assert.match(shape.notes[0], /could not be followed.*no result/);
    const login = Object.assign(new Error('[SESSION_EXPIRED] x'), { code: 'SESSION_EXPIRED', exitCode: 77 });
    await assert.rejects(() => followActiveTask({ read: reader([login]).read, submitData: { task_id: TASK } }), (e) => e.exitCode === 77);
    const pend = reader([{ task: { status: 1 } }]);
    const slept = [];
    const p = await followActiveTask({ read: pend.read, submitData: { task_id: TASK }, sleep: async (ms) => { slept.push(ms); } });
    assert.deepEqual([p.refused, p.task.state, p.task.settled, p.task.polls, pend.seen.length], [null, 'pending', false, 60, 60]);
    assert.match(p.notes[0], /still running after 60 reads.*do not submit again/);
});

// ════════ the guard: the registered request of each write, and nothing else ════════

const submitReq = (body) => buildRequest({ site: ark, path: SUBMIT, method: 'POST', body, headers: [['x-subsystem', 'ark']] });
const putReq = (path, body) => buildRequest({ site: ark, path, method: 'PUT', body });

test('the registry passes exactly the requests the command builds, and refuses a body or a path the page does not send — before anything leaves', () => {
    for (const active of ['offline', 'online']) assert.equal(assertWriteRequest(submitReq(activeTaskBody({ id: GID, active })), 'promotion.group.active').id, 'promotion.group.active');
    assert.equal(assertWriteRequest(submitReq(activeTaskBody({ id: 7001234567, active: 'offline' })), 'promotion.group.active').id, 'promotion.group.active', 'a numeric id');
    assert.equal(assertWriteRequest(submitReq(activeTaskBody({ id: 1, active: 'online' })), 'promotion.group.active').id, 'promotion.group.active', 'the smallest numeric id');
    // the path checks do not need a path to be called: without one the id is "not there"
    for (const id of ['promotion.group.delete', 'promotion.presale.end', 'live_flash.group.active']) {
        assert.match(writeEntry(id).check({ action: 'offline' }, {}), /activity id in the path/, id);
        assert.match(writeEntry(id).check({ action: 'offline' }, {}, 42), /activity id in the path/, `${id} with a path that is not text`);
    }
    assert.equal(assertWriteRequest(buildRequest({ site: ark, path: groupPath(GID), method: 'DELETE' }), 'promotion.group.delete').id, 'promotion.group.delete');
    assert.equal(assertWriteRequest(putReq(presaleEndPath(GID), actionBody('offline')), 'promotion.presale.end').id, 'promotion.presale.end');
    const e = writeEntry('promotion.group.active');
    assert.deepEqual([e.risk, e.undo, e.live, e.method, e.path], ['buyer-visible', 'self', null, 'POST', '/api/edith/long_task/task/submit']);
    assert.deepEqual([writeEntry('promotion.group.delete').undo, writeEntry('promotion.presale.end').undo], [null, null]);
});

test('no continue / bypass flag can be sent: every flag the specs name is refused in the task\'s extra, at the top of the body and in a PUT body', () => {
    const base = activeTaskBody({ id: GID, active: 'offline' });
    for (const flag of ['confirm_delivery', 'confirmDelivery', 'bypass_express_no_verification', 'ignore_warning', 'ignoreWarning', 'ignore_notice', 'force', 'skip_check', 'skipCheck', 'continue', 'confirm']) {
        const inExtra = { ...base, input: { extra: { ...base.input.extra, [flag]: true } } };
        assert.throws(() => assertWriteRequest(submitReq(inExtra), 'promotion.group.active'), (e) => guardRefused(e) && new RegExp(`extra carries ${flag}`).test(e.message), `${flag} in extra`);
        assert.throws(() => assertWriteRequest(submitReq({ ...base, [flag]: true }), 'promotion.group.active'), (e) => guardRefused(e) && new RegExp(flag).test(e.message), `${flag} at the top`);
        assert.throws(() => assertWriteRequest(putReq(presaleEndPath(GID), { action: 'offline', [flag]: true }), 'promotion.presale.end'), (e) => guardRefused(e) && new RegExp(flag).test(e.message), `${flag} in a PUT`);
        assert.throws(() => assertWriteRequest(putReq(`edith:/live-flash/group/${GID}/active`, { action: 'offline', [flag]: true }), 'live_flash.group.active'), guardRefused, `${flag} in the live-flash PUT`);
    }
});

test('the long task is held to the page\'s task: its name, module, alias, an input with extra only, a real id, active offline / online', () => {
    const base = activeTaskBody({ id: GID, active: 'online' });
    const refuse = (body, re, why) => assert.throws(() => assertWriteRequest(submitReq(body), 'promotion.group.active'), (e) => guardRefused(e) && re.test(e.message), why);
    refuse({ ...base, task_name: 'single_promotion_target_delete' }, /task_name must be "promotion_active_group"/, 'another task');
    refuse({ ...base, task_name: 'promotion_single_edit' }, /task_name must be/, 'the create / edit task');
    refuse({ ...base, module_name: 'promotion' }, /module_name must be "jpromotion-service-longtask"/, 'another module');
    refuse({ ...base, module_name: ' jpromotion-service-longtask' }, /module_name must be/, 'the leading-space module of the edit task');
    refuse({ ...base, subsystem_alias: 'other' }, /subsystem_alias must be "ark"/, 'another alias');
    refuse({ ...base, input: { extra: base.input.extra, file_info: { file_id: 'F' } } }, /input carries "file_info"/, 'a spreadsheet');
    refuse({ ...base, input: [] }, /input must be an object/, 'input a list');
    refuse({ ...base, input: { extra: [] } }, /input\.extra must be an object/, 'extra a list');
    for (const [extra, re, why] of [
        [{ group_id: GID, active: 'pause' }, /active must be "offline"/, 'a word of our own'], [{ group_id: GID, active: 'ONLINE' }, /active must be/, 'a capital'], [{ group_id: GID }, /active must be/, 'no active'],
        [{ active: 'online' }, /group_id must be the activity's id/, 'no group'], [{ group_id: 'display', active: 'online' }, /group_id must be/, 'a word'], [{ group_id: '', active: 'online' }, /group_id must be/, 'empty'],
        [{ group_id: 'a/b1', active: 'online' }, /group_id must be/, 'a path'], [{ group_id: 0, active: 'online' }, /group_id must be/, 'zero'], [{ group_id: 1.5, active: 'online' }, /group_id must be/, 'a fraction'],
        [{ group_id: ['1'], active: 'online' }, /group_id must be/, 'a list'], [{ group_id: GID, groupId: GID, active: 'online' }, /extra carries groupId/, 'the camelCase spelling beside it'],
    ]) refuse({ ...base, input: { extra } }, re, why);
    // a batch is not this write
    refuse({ ...base, input: { extra: { group_id: [GID, OTHER], active: 'offline' } } }, /group_id must be/, 'several groups');
});

test('the DELETE and the two PUTs: the id is in the path and is checked there; a body, a query string, another method or another path is refused', () => {
    const del = (path, over = {}) => ({ ...buildRequest({ site: ark, path, method: 'DELETE' }), ...over });
    assert.equal(assertWriteRequest(del(groupPath(GID)), 'promotion.group.delete').id, 'promotion.group.delete');
    for (const id of ['display', 'groups', 'x', 'a%2Fb']) {
        assert.throws(() => assertWriteRequest(del(`edith:/promotion/group/${id}`), 'promotion.group.delete'), (e) => guardRefused(e) && /activity id in the path/.test(e.message), id);
    }
    // a dot segment is resolved by the URL itself: the request that would go out is a different path, which the registry does not know
    assert.throws(() => assertWriteRequest(del('edith:/promotion/group/%2e%2e'), 'promotion.group.delete'), guardRefused);
    assert.throws(() => assertWriteRequest(del('edith:/promotion/group/..'), 'promotion.group.delete'), guardRefused);
    assert.throws(() => assertWriteRequest(del(groupPath(GID), { body: '{}' }), 'promotion.group.delete'), (e) => guardRefused(e) && /no body/.test(e.message), 'a body');
    assert.throws(() => assertWriteRequest({ ...del(groupPath(GID)), url: `${del(groupPath(GID)).url}?force=true` }, 'promotion.group.delete'), (e) => guardRefused(e) && /carries the query force/.test(e.message), 'a query');
    assert.throws(() => assertWriteRequest(buildRequest({ site: ark, path: groupPath(GID), method: 'POST', body: {} }), 'promotion.group.delete'), (e) => guardRefused(e) && /DELETE/.test(e.message), 'POST');
    assert.throws(() => assertWriteRequest(buildRequest({ site: ark, path: groupPath(GID), method: 'GET' }), 'promotion.group.delete'), guardRefused, 'GET');
    assert.throws(() => assertWriteRequest(del('edith:/promotion/group/1/2'), 'promotion.group.delete'), guardRefused, 'two segments');
    // 结束
    assert.throws(() => assertWriteRequest(putReq(presaleEndPath(GID), { action: 'online' }), 'promotion.presale.end'), (e) => guardRefused(e) && /action must be "offline"/.test(e.message), 'online is not 结束');
    assert.throws(() => assertWriteRequest(putReq(presaleEndPath(GID), {}), 'promotion.presale.end'), guardRefused, 'no action');
    assert.throws(() => assertWriteRequest(putReq('edith:/promotion/group/display/active_new', { action: 'offline' }), 'promotion.presale.end'), guardRefused, 'a word for the id');
    assert.throws(() => assertWriteRequest(buildRequest({ site: ark, path: presaleEndPath(GID), method: 'POST', body: { action: 'offline' } }), 'promotion.presale.end'), guardRefused, 'POST');
    assert.throws(() => assertWriteRequest(putReq(`edith:/promotion/group/${GID}/active`, { action: 'offline' }), 'promotion.presale.end'), guardRefused, 'another suffix');
});

test('the read guard still sends only GET to promotion/groups: the same path is the legacy front end\'s CREATE as a POST, and the writes of this package are never reads', () => {
    assert.equal(isReadRequest('GET', '/api/edith/promotion/groups'), true);
    assert.equal(isReadRequest('POST', '/api/edith/promotion/groups', '{"promotion_type":200}'), false);
    assert.throws(() => assertReadRequest({ method: 'POST', url: 'https://ark.xiaohongshu.com/api/edith/promotion/groups', body: '{}' }), (e) => e.code === 'READ_GUARD' && /nothing was sent/.test(e.message));
    for (const [m, p] of [['DELETE', groupPath(GID)], ['PUT', presaleEndPath(GID)], ['PUT', `edith:/live-flash/group/${GID}/active`], ['POST', SUBMIT]]) {
        const request = buildRequest({ site: ark, path: p.startsWith('edith:') ? p : p, method: m, body: m === 'DELETE' ? undefined : {} });
        assert.throws(() => assertReadRequest(request), (e) => e.code === 'READ_GUARD', `${m} ${p}`);
    }
    assert.equal(isReadRequest('GET', '/api/edith/promotion/group/display'), true, 'the 定金预售 list is a GET');
    assert.equal(isReadRequest('GET', '/api/edith/live-flash/cut_flow'), true);
    assert.equal(isReadRequest('GET', '/api/edith/live-flash/group'), true);
    assert.equal(isReadRequest('GET', '/api/edith/long_task/task/detail'), true);
});

// ════════ the command: preview ════════

test('preview: nothing is read, nothing is sent; the exact request of each action, the page\'s confirm text with the name open, the effect and the way back', async () => {
    const cases = [
        ['pause', 'promotion.group.active', 'POST', SUBMIT, { task_name: 'promotion_active_group', module_name: 'jpromotion-service-longtask', input: { extra: { group_id: GID, active: 'offline' } }, subsystem_alias: 'ark' }, `xhs promotion-group-state --group-id ${GID} --action continue --execute`],
        ['continue', 'promotion.group.active', 'POST', SUBMIT, { task_name: 'promotion_active_group', module_name: 'jpromotion-service-longtask', input: { extra: { group_id: GID, active: 'online' } }, subsystem_alias: 'ark' }, `xhs promotion-group-state --group-id ${GID} --action pause --execute`],
        ['delete', 'promotion.group.delete', 'DELETE', groupPathOf(GID), undefined, undefined],
        ['end', 'promotion.presale.end', 'PUT', endPathOf(GID), { action: 'offline' }, undefined],
    ];
    for (const [action, write, method, path, body, undo] of cases) {
        const { out, r, it, h } = await run({ action }, {});
        assert.equal(h.seen.length, 0, `${action}: nothing read or sent`);
        assert.deepEqual([r.executed, out.exitCode, r.write.id, r.write.risk, r.write.validatedLive, r.summary.overall], [false, 0, write, 'buyer-visible', false, 'PREVIEW_ONLY'], action);
        assert.equal(it.outcome, 'PREVIEW');
        assert.deepEqual([it.request.method, it.request.url], [method, `https://ark.xiaohongshu.com${path}`], action);
        assert.deepEqual(it.request.body, body, action);
        assert.equal(it.undo, undo, action);
        assert.match(r.note, /nothing was read or sent/);
        assert.match(r.effect, /买家可见/);
        assert.equal(typeof r.pageRule, 'string');
        assert.equal(r.confirm.nameKnown, false);
        // the preview's request is one the registry passes
        const sent = { method: it.request.method, url: it.request.url, body: it.request.body === undefined ? undefined : JSON.stringify(it.request.body) };
        assert.equal(assertWriteRequest(sent, write).id, write, action);
    }
    const pause = await run({ action: 'pause' }, {});
    assert.deepEqual(pause.r.confirm, { title: '提示', text: '确定要暂停促销活动：<活动名称>吗？', nameKnown: false });
    assert.equal(pause.it.request.headers['x-subsystem'], 'ark');
    const del = await run({ action: 'delete' }, {});
    assert.match(del.r.effect, /不可恢复/);
    assert.equal('headers' in del.it.request && 'Content-Type' in del.it.request.headers, false, 'a DELETE has no body and no content type');
    const end = await run({ action: 'end' }, {});
    assert.deepEqual(end.r.confirm, { title: '确定结束活动吗？', text: '确认结束该活动吗？', nameKnown: false, whenRunning: '结束后已付定金的商品仍需履行定金预售承诺；确定结束该活动吗？' });
    assert.match(end.r.effect, /不可撤销/);
});

test('usage: an unknown action, a bad id, --show with --execute, http for a write — all refused before anything is read or sent', async () => {
    const attempt = async (opts, ctxOver = {}) => {
        const h = harness(() => { throw new Error('nothing may be sent'); });
        await assert.rejects(() => cmd.run({ 'group-id': GID, ...opts }, { ...h.ctx, ...ctxOver }), usage);
        assert.equal(h.seen.length, 0);
        return h;
    };
    await attempt({ action: 'activate' });
    await attempt({ action: undefined });
    await attempt({ action: 'pause', 'group-id': 'display' });
    await attempt({ action: 'pause', 'group-id': '' });
    await attempt({ action: 'pause', show: true, execute: true });
    await attempt({ action: 'pause', execute: true, transport: 'http' });
    await attempt({ action: 'delete', execute: true, transport: 'http' });
    await attempt({ action: 'end', execute: true, transport: 'http' });
    await attempt({ action: 'pause', execute: true }, { env: { XHS_TRANSPORT: 'http' } });
    await attempt({ action: 'pause', execute: true, 'http-acceptance': true });          // an acceptance run needs --transport http
    const refused = await (async () => {
        const h = harness(() => { throw new Error('nothing may be sent'); });
        try { await cmd.run({ 'group-id': GID, action: 'pause', execute: true, transport: 'http' }, h.ctx); } catch (e) { return e; }
        return null;
    })();
    assert.match(refused.message, /cannot go over direct HTTP.*has not been accepted over HTTP/);
});

// ════════ the command: pause / continue (a long task) ════════

test('pause a running 单品特价: the list asked for this id, ONE task submitted with the page\'s body and header, the task followed, the list read again → VERIFIED_SUCCESS; the name once', async () => {
    const { r, it, h, st, out } = await run({ action: 'pause', execute: true }, { rows: [single()] });
    assert.deepEqual(seq(h), [LIST, SUBMIT_SEQ, DETAIL_SEQ, LIST]);
    const q = h.seen[0].query;
    assert.deepEqual([q.group_keyword, q.page, q.per_page, q.promotion_type, q.new_promotion, q.sort, q.target_query_type, q.sku_keyword], [GID, '1', '10', '100', 'true', '_id', '1', '']);
    const sent = h.seen[1];
    assert.equal(sent.rawBody, JSON.stringify({ task_name: 'promotion_active_group', module_name: 'jpromotion-service-longtask', input: { extra: { group_id: GID, active: 'offline' } }, subsystem_alias: 'ark' }));
    assert.equal(headerOf(sent, 'x-subsystem'), 'ark');
    assert.equal(h.seen[2].query.task_id, TASK);
    assert.equal(headerOf(h.seen[2], 'x-subsystem'), 'ark');
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.targetId, r.summary.overall], ['VERIFIED_SUCCESS', 0, 1, GID, 'VERIFIED']);
    assert.deepEqual([it.readBack.matched, it.readBack.mismatched, it.readBack.unverified], [['paused', 'ended'], [], []]);
    assert.deepEqual(it.state.status, { before: { value: 1, name: '进行中' }, after: { value: 2, name: '已暂停' } });
    assert.equal(it.state.activity.label, '单品特价');
    assert.deepEqual(it.state.confirm, { title: '提示', text: `确定要暂停促销活动：${ACT_NAME}吗？`, nameKnown: true });
    assert.equal(it.undo, `xhs promotion-group-state --group-id ${GID} --action continue --execute`);
    assert.equal(it.readBack.info.taskId, TASK);
    assert.equal(it.readBack.info.taskState, 'finished');
    assert.equal('recheck' in it, false);
    assert.equal(h.notes.some((n) => /\[WRITE\]/.test(n)), true);
    // the seller's other data and the creator are nowhere in the result, and the name is shown once
    const text = JSON.stringify(r);
    for (const v of Object.values(PERSONAL).flat()) assert.equal(text.includes(String(v)), false, String(v));
    assert.equal(text.split(ACT_NAME).length - 1, 1, 'the activity\'s name once');
});

test('continue a paused 单品特价 (running and not yet started): the request carries online; the read-back accepts 进行中 or 未开始 (not paused, not ended)', async () => {
    for (const [window, status] of [[DURING, 1], [BEFORE, 0]]) {
        const { it, st, h } = await run({ action: 'continue', execute: true }, { rows: [single({ ...window, status: 2 })] });
        assert.equal(it.outcome, 'VERIFIED_SUCCESS', JSON.stringify(window));
        assert.equal(h.seen[1].body.input.extra.active, 'online');
        assert.equal(st.rows[0].status, status);
        assert.equal(it.undo, `xhs promotion-group-state --group-id ${GID} --action pause --execute`);
    }
});

test('the id goes out as the row has it: a numeric id stays a number in the task\'s body, the list is asked with its text', async () => {
    const id = 7001234567;
    const { it, h } = await run({ action: 'pause', execute: true, 'group-id': String(id) }, { rows: [single({ id })] });
    assert.equal(it.outcome, 'VERIFIED_SUCCESS');
    assert.strictEqual(h.seen[1].body.input.extra.group_id, id);
    assert.equal(h.seen[0].query.group_keyword, String(id));
});

test('numeric ids in the DELETE and the 结束 PUT: the path carries the text of the id asked for, the rows are matched by it', async () => {
    const id = 7001234567;
    const del = await run({ action: 'delete', execute: true, 'group-id': String(id) }, { rows: [single({ id })] });
    assert.deepEqual([del.it.outcome, del.h.seen.find((s) => s.method === 'DELETE').pathname], ['ACCEPTED_UNVERIFIED', groupPathOf(id)]);
    assert.equal(del.st.writes.length, 1);
    const end = await run({ action: 'end', execute: true, 'group-id': String(id) }, { presale: [presaleRow({ id, status: 0 })] });
    assert.deepEqual([end.it.outcome, end.h.seen.find((s) => s.method === 'PUT').pathname, end.it.targetId], ['VERIFIED_SUCCESS', endPathOf(id), String(id)]);
});

test('a platform that ignored the id filter: every row is held to the id, the next page is read, and the right row is the one acted on', async () => {
    const { it, h, st } = await run({ action: 'pause', execute: true }, { rows: [single()], others: 12, ignoreFilter: true });
    assert.equal(it.outcome, 'VERIFIED_SUCCESS');
    // 12 others then the row: page 1 (10 others), page 2 (2 others + the row); the read-back pages again
    assert.deepEqual(seq(h).slice(0, 3), [LIST, LIST, SUBMIT_SEQ]);
    assert.deepEqual([h.seen[0].query.page, h.seen[1].query.page], ['1', '2']);
    assert.equal(st.rows[0].status, 2);
    assert.equal(h.seen[2].body.input.extra.group_id, GID);
});

test('not found → STATE_CONFLICT NOT_FOUND, nothing sent; a lookup that hits its cap is not an answer (FAILED, not sent)', async () => {
    const none = await run({ action: 'pause', execute: true }, { rows: [] });
    assert.deepEqual([none.it.outcome, none.out.exitCode, none.st.writes.length, seq(none.h)], ['STATE_CONFLICT', 1, 0, [LIST]]);
    assert.match(none.it.detail, /^nothing was sent: NOT_FOUND: .* has no activity with this id \(read 0 of 0 rows\)/);
    // a delete of an id that is not there says it may be gone already — it does not claim so, and nothing is sent
    const gone = await run({ action: 'delete', execute: true }, { rows: [] });
    assert.deepEqual([gone.it.outcome, gone.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(gone.it.detail, /NOT_FOUND: .* \(read 0 of 0 rows\) — if it was deleted before, there is nothing left to do$/);
    assert.equal(/deleted before/.test(none.it.detail), false, 'only a delete says it');
    const goneShow = await run({ action: 'delete', show: true }, { rows: [] });
    assert.match(goneShow.r.note, /NOT_FOUND: .*if it was deleted before, there is nothing left to do; nothing was sent$/);
    const other = await run({ action: 'pause', execute: true }, { rows: [single({ id: OTHER })] });
    assert.equal(other.it.outcome, 'STATE_CONFLICT', 'a different activity is not this one, whatever the filter returned');
    const capped = await run({ action: 'pause', execute: true }, { rows: [], others: 400, ignoreFilter: true });
    assert.deepEqual([capped.it.outcome, capped.it.notSent, capped.st.writes.length, capped.h.seen.length], ['FAILED', true, 0, MAX_LOOKUP_PAGES]);
    assert.match(capped.it.detail, /^not sent: the current state could not be read \(\[LOOKUP_INCOMPLETE\].*stopped at 300 of 400 rows/);
});

test('a list that runs dry before its own total is not an answer: FAILED, not sent, the words say so', async () => {
    const h = harness((r) => (r.pathname === GROUPS ? ok({ groups: [], total: 5 }) : ok({})));
    const out = await cmd.run({ 'group-id': GID, action: 'pause', execute: true }, h.ctx);
    const it = out.result.items[0];
    assert.deepEqual([it.outcome, it.notSent, h.seen.length], ['FAILED', true, 1]);
    assert.match(it.detail, /\[LOOKUP_INCOMPLETE\].*stopped at 0 of 5 rows \(the list ran out before its own total\): whether it exists is not known/);
    const capped = await run({ action: 'pause', execute: true }, { rows: [], others: 400, ignoreFilter: true });
    assert.match(capped.it.detail, /\(the cap of the lookup\)/);
});

test('the page\'s rules before sending: a 限时抢购 that has started, an ended activity, a task running (校验中), the boundary second → STATE_CONFLICT with the reason, nothing sent', async () => {
    const cases = [
        [{ rows: [limited({ ...DURING, status: 1 })] }, 'pause', /限时抢购活动开始后不能暂停、删除、修改活动时间/],
        [{ rows: [limited({ ...DURING, status: 2 })] }, 'continue', /限时抢购活动开始后不能暂停/],
        [{ rows: [limited({ ...DURING, status: 1 })] }, 'delete', /限时抢购活动开始后不能暂停、删除/],
        [{ rows: [single({ ...AFTER, status: 3 })] }, 'pause', /end time has passed|已结束/],
        [{ rows: [single({ ...AFTER, status: 3 })] }, 'continue', /已结束/],
        [{ rows: [single({ status: 3 })] }, 'pause', /lists this activity as 已结束/],
        [{ rows: [single({ task_status: 1 })] }, 'pause', /校验中/],
        [{ rows: [single({ task_status: 1 })] }, 'delete', /校验中/],
        [{ rows: [single({ start_time: NOW_S })] }, 'pause', /the second the activity starts or ends/],
    ];
    for (const [cfg, action, re] of cases) {
        const { it, st, h, out } = await run({ action, execute: true }, cfg);
        assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['STATE_CONFLICT', 0, 1], `${action} ${re}`);
        assert.match(it.detail, /^nothing was sent: /);
        assert.match(it.detail, re);
        assert.equal(h.seen.every((s) => s.method === 'GET'), true);
        assert.equal(h.seen.length, 1, 'one list read, nothing else');
    }
});

test('the opposite state is already there → NO_CHANGE_NEEDED, nothing sent (pause a paused one, continue a running one)', async () => {
    const paused = await run({ action: 'pause', execute: true }, { rows: [single({ status: 2 })] });
    assert.deepEqual([paused.it.outcome, paused.st.writes.length, paused.out.exitCode, paused.r.summary.overall], ['NO_CHANGE_NEEDED', 0, 0, 'NO_CHANGE']);
    assert.match(paused.it.detail, /already at the requested value; nothing was sent/);
    const running = await run({ action: 'continue', execute: true }, { rows: [single()] });
    assert.deepEqual([running.it.outcome, running.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
});

test('a row the page code does not describe is SCHEMA_MISMATCH (FAILED, not sent): an unknown status, a businessType of another kind, times in milliseconds, a row with no id', async () => {
    for (const [cfg, re] of [
        [{ rows: [single({ status: 9 })] }, /status is not one of/],
        [{ rows: [single({ business_type: 3 })] }, /businessType is neither 10/],
        [{ rows: [single({ start_time: NOW_S * 1000 })] }, /startTime is not a unix time in seconds/],
        [{ rows: [single({ task_status: 'running' })] }, /taskStatus is not a whole number/],
    ]) {
        const { it, st, out } = await run({ action: 'pause', execute: true }, cfg);
        assert.deepEqual([it.outcome, it.notSent, st.writes.length, out.exitCode], ['FAILED', true, 0, 1], String(re));
        assert.match(it.detail, /^not sent: the current state could not be read \(\[SCHEMA_MISMATCH\]/);
        assert.match(it.detail, re);
    }
    // a list that has a row with no id, and a list whose answer lacks the total
    const h = harness((r) => (r.pathname === GROUPS ? ok({ groups: [{ name: 'x' }], total: 1 }) : ok({})));
    const out = await cmd.run({ 'group-id': GID, action: 'pause', execute: true }, h.ctx);
    assert.match(out.result.items[0].detail, /a row has no id/);
    const h2 = harness((r) => (r.pathname === GROUPS ? ok({ groups: [] }) : ok({})));
    const out2 = await cmd.run({ 'group-id': GID, action: 'pause', execute: true }, h2.ctx);
    assert.match(out2.result.items[0].detail, /reports no usable total/);
});

test('a task that finished unsuccessfully: the state not reached → FAILED with the platform\'s words; the state reached all the same → OBSERVED_DESIRED_STATE; the write was sent once and the task is not submitted again', async () => {
    const failed = await run({ action: 'pause', execute: true }, { rows: [single()], apply: 'none', task: { status: 3, result: { success: false, msg: '促销活动已结束' } } });
    assert.equal(failed.it.outcome, 'FAILED');
    assert.match(failed.it.detail, /refused the object: the task finished unsuccessfully: 促销活动已结束; the read-back shows the requested state was not reached/);
    assert.equal(failed.st.writes.length, 1);
    assert.equal('undo' in failed.it, false, 'the way back is not offered for a refusal that left the state as it was');
    const observed = await run({ action: 'pause', execute: true }, { rows: [single()], task: { status: 3, result: { success: false, msg: '处理中' } } });
    assert.equal(observed.it.outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(observed.it.detail, /failure rows do not mean nothing changed|yet the read-back shows the requested state/);
    assert.match(observed.it.recheck, /^xhs promotion-group-state --group-id .* --action pause --show/);
    assert.equal(observed.out.exitCode, 1);
    // the file of failed rows is named, never downloaded or printed
    const file = await run({ action: 'pause', execute: true }, { rows: [single()], apply: 'none', task: { status: 3, result: { success: false, msg: 'x', file_url: 'https://files.example/signed-link-123' } } });
    assert.match(file.it.detail, /file of the rows that failed; it is not downloaded/);
    assert.equal(JSON.stringify(file.r).includes('signed-link-123'), false);
    // the task timed out / errored
    const timeout = await run({ action: 'pause', execute: true }, { rows: [single()], apply: 'none', task: { status: 4 } });
    assert.equal(timeout.it.outcome, 'FAILED');
    assert.match(timeout.it.detail, /timed out/);
    // the legacy extra_json verdict
    const extra = await run({ action: 'pause', execute: true }, { rows: [single()], apply: 'none', task: { status: 3, result: { success: true, msg: 'Finished', extra_json: '{"success":false,"msg":"促销不存在"}' } } });
    assert.equal(extra.it.outcome, 'FAILED');
    assert.match(extra.it.detail, /the task's own result says it failed: 促销不存在/);
});

test('a task still running after the polling → ACCEPTED_UNVERIFIED with the note, the read-back as it is, one submit, a recheck and no second submit', async () => {
    const { it, st, h, out } = await run({ action: 'pause', execute: true }, { rows: [single()], task: { status: 1 } });
    assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['ACCEPTED_UNVERIFIED', 1, 1]);
    assert.match(it.detail, /still running after 60 reads.*do not submit again/);
    assert.match(it.recheck, /--show/);
    assert.equal(h.seen.filter((s) => s.method === 'POST').length, 1);
    assert.equal(h.seen.filter((s) => s.pathname === DETAIL).length, 60);
    assert.equal(h.sleeps.filter((ms) => ms === 1000).length, 59, 'the page\'s one second between reads');
});

test('a submit answer with no task id: the group is read back and the task\'s verdict is said to be unknown → ACCEPTED_UNVERIFIED, one submit', async () => {
    const { it, st, h } = await run({ action: 'pause', execute: true }, { rows: [single()], submit: ok({}) });
    assert.deepEqual([it.outcome, st.writes.length], ['ACCEPTED_UNVERIFIED', 1]);
    assert.match(it.detail, /the long task could not be followed \(the submit answer carries no task id\)/);
    assert.equal(h.seen.some((s) => s.pathname === DETAIL), false);
    assert.equal(seq(h).at(-1), LIST, 'the list is read again all the same');
});

test('the task\'s own answer cannot be read (an error, or a shape that is not the page\'s): a note, the group is read back, nothing is thrown', async () => {
    const platformDown = platform({ rows: [single()] });
    const base = platformDown.handler;
    const h = harness((r) => (r.pathname === DETAIL ? { code: 1001, success: false, msg: 'ok', data: null } : base(r)));
    const out = await cmd.run({ 'group-id': GID, action: 'pause', execute: true }, h.ctx);
    const it = out.result.items[0];
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(it.detail, /the long task TASK-0000000001 could not be followed \(\[PLATFORM_ERROR\]/);
    assert.equal(platformDown.st.writes.length, 1);
});

test('the platform says no (HTTP 200, code 402 / 403 / -22, a dialog): FAILED with its words and its code, nothing read back, nothing sent again — no continue flag exists to send', async () => {
    for (const [code, msg] of [[402, '该活动存在风险，是否继续'], [403, '无权限'], [-22, 'reject_dialog']]) {
        const { it, st, h, out } = await run({ action: 'pause', execute: true }, { rows: [single()], submit: { code, success: false, msg } });
        assert.deepEqual([it.outcome, out.exitCode, st.writes.length], ['FAILED', 1, 1], String(code));
        assert.match(it.detail, new RegExp(`the platform said no: ${msg}`));
        assert.equal(it.answer.code, code);
        assert.equal(seq(h).length, 2, 'the lookup and the one submit: no read-back, no second request');
        assert.equal('undo' in it, false);
    }
    // an inner verdict that says no is the same
    const inner = await run({ action: 'pause', execute: true }, { rows: [single()], submit: { code: 0, success: true, msg: '成功', data: { response: { success: false, msg: '促销已删除', code: 5 } } } });
    assert.equal(inner.it.outcome, 'FAILED');
    assert.match(inner.it.detail, /促销已删除/);
});

test('a platform that says ok and does nothing → ACCEPTED_UNVERIFIED with the status as it is, the list read again without re-sending; a list that lags the write is waited for', async () => {
    const none = await run({ action: 'pause', execute: true }, { rows: [single()], apply: 'none' });
    assert.deepEqual([none.it.outcome, none.st.writes.length, none.out.exitCode], ['ACCEPTED_UNVERIFIED', 1, 1]);
    assert.deepEqual(none.it.readBack.mismatched, [{ field: 'paused', requested: true, observed: false }]);
    assert.equal(none.it.readBack.reads, 4);
    assert.deepEqual(none.h.sleeps.filter((ms) => ms === 2000), [2000, 2000, 2000]);
    assert.equal(none.h.seen.filter((s) => s.pathname === DETAIL).length, 1, 'the task is followed once, not once per re-read');
    assert.match(none.it.recheck, /--show/);
    const lag = await run({ action: 'pause', execute: true }, { rows: [single()], lag: 2 });
    assert.deepEqual([lag.it.outcome, lag.st.writes.length, lag.it.readBack.reads], ['VERIFIED_SUCCESS', 1, 3]);
});

test('the group has gone from the list after a pause, and one whose window moved: ACCEPTED_UNVERIFIED (nothing is known of a row that is not there) / CHANGED_WITH_SIDE_EFFECT (the window moved unasked)', async () => {
    const p = platform({ rows: [single()] });
    const base = p.handler;
    let wrote = false;
    const h = harness((r) => {
        if (r.pathname === SUBMIT) wrote = true;
        if (wrote && r.pathname === GROUPS) return ok({ groups: [], total: 0 });
        return base(r);
    });
    const gone = (await cmd.run({ 'group-id': GID, action: 'pause', execute: true }, h.ctx)).result.items[0];
    assert.equal(gone.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(gone.readBack.unverified, ['paused', 'ended']);
    const q = platform({ rows: [single()] });
    const qb = q.handler;
    const h2 = harness((r) => {
        const a = qb(r);
        if (r.pathname === GROUPS && q.st.writes.length) a.data.groups = a.data.groups.map((x) => ({ ...x, end_time: x.end_time + 3600 }));
        return a;
    });
    const moved = (await cmd.run({ 'group-id': GID, action: 'pause', execute: true }, h2.ctx)).result.items[0];
    assert.equal(moved.outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(moved.detail, /moved unasked: endTime/);
});

test('what the run announces on stderr before it sends (one line, the reads and the one write); and an unknown site is a usage error', async () => {
    const notes = async (action, cfg) => (await run({ action, execute: true }, cfg)).h.notes.filter((n) => /^\[WRITE\]/.test(n));
    assert.deepEqual(await notes('pause', { rows: [single()] }), ['[WRITE] the activity looked up in its list, one long task submitted and followed with reads, the list read again']);
    assert.deepEqual(await notes('delete', { rows: [single()] }), ['[WRITE] the activity looked up in its list, one DELETE, the list read again']);
    assert.deepEqual(await notes('end', { presale: [presaleRow()] }), ['[WRITE] the 定金预售 looked up in its lists, one PUT active_new, the lists read again']);
    const h = harness(() => ok({}));
    await assert.rejects(() => cmd.run({ 'group-id': GID, action: 'pause', site: '' }, h.ctx), usage);
    await assert.rejects(() => cmd.run({ 'group-id': GID, action: 'pause', site: 'nowhere' }, h.ctx), usage);
});

test('a list that is not read whole AFTER the write says nothing about the activity: ACCEPTED_UNVERIFIED with the note, no "gone" claimed, one send', async () => {
    for (const action of ['pause', 'delete']) {
        const p = platform({ rows: [single()] });
        const base = p.handler;
        const h = harness((r) => (r.pathname === GROUPS && p.st.writes.length ? ok({ groups: [], total: 4 }) : base(r)));
        const out = await cmd.run({ 'group-id': GID, action, execute: true }, h.ctx);
        const it = out.result.items[0];
        assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED', action);
        assert.equal(p.st.writes.length, 1, action);
        assert.match(it.detail, /the list was not read whole \(0 of 4 rows\): a row that is not there is not known to be gone/, action);
        assert.deepEqual(it.readBack.matched, [], action);
        assert.equal(it.readBack.unverified.length > 0, true, action);
    }
});

test('a login stop in the middle ends the run (exit 77); nothing is retried', async () => {
    const p = platform({ rows: [single()] });
    const h = harness(p.handler);
    // a 401 is turned into a login stop by the transport: emulate it with a transport that answers HTTP 401 for the submit
    const ctx = {
        ...h.ctx,
        transportFactory: () => ({
            request: async (request) => {
                const u = new URL(request.url);
                if (u.pathname === SUBMIT) return { sent: true, status: 401, text: '{"code":-101}', responseURL: request.url, contentType: 'application/json' };
                const entry = { method: request.method, pathname: u.pathname, search: u.search, rawBody: request.body ?? null, headers: {}, body: request.body ? JSON.parse(request.body) : null, query: Object.fromEntries(u.searchParams) };
                return { sent: true, status: 200, text: JSON.stringify(p.handler(entry)), responseURL: request.url, contentType: 'application/json' };
            },
            close() {},
        }),
    };
    const out = await cmd.run({ 'group-id': GID, action: 'pause', execute: true }, ctx);
    assert.equal(out.exitCode, 77);
    assert.equal(out.result.stopped.code, 'SESSION_EXPIRED');
    assert.equal(p.st.writes.length, 0);
});

// ════════ the command: delete ════════

test('delete a running 单品特价: the list, ONE DELETE with no body and no query, the list again — the row gone is ACCEPTED_UNVERIFIED (the page has no 已删除 view), with the reason and no undo', async () => {
    const { r, it, h, st, out } = await run({ action: 'delete', execute: true }, { rows: [single()] });
    assert.deepEqual(seq(h), [LIST, `DELETE promotion/group/${GID}`, LIST]);
    const sent = h.seen[1];
    assert.deepEqual([sent.rawBody, sent.search, st.writes.length], [null, '', 1]);
    assert.deepEqual([it.outcome, out.exitCode, r.summary.overall], ['ACCEPTED_UNVERIFIED', 1, 'UNCERTAIN']);
    assert.deepEqual([it.readBack.matched, it.readBack.mismatched], [['listed'], []]);
    assert.deepEqual(it.readBack.cannotVerify.map((c) => c.field), ['deleted']);
    assert.match(it.detail, /sent but not verifiable: deleted/);
    assert.deepEqual(it.state.listing, { stillListed: false });
    assert.equal('undo' in it, false, 'a delete cannot be put back');
    assert.match(it.recheck, /--action delete --show/);
    assert.deepEqual(it.state.confirm, { title: '提示', text: `确定要删除促销活动：${ACT_NAME}吗？`, nameKnown: true });
    assert.equal(JSON.stringify(r).split(ACT_NAME).length - 1, 1);
});

test('delete: the row still listed → ACCEPTED_UNVERIFIED with listed read back differently; a platform that lags is waited for (reads only); limited-time and ended rows follow the page', async () => {
    const still = await run({ action: 'delete', execute: true }, { rows: [single()], apply: 'none' });
    assert.equal(still.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(still.it.readBack.mismatched, [{ field: 'listed', requested: false, observed: true }]);
    assert.equal(still.it.readBack.reads, 4);
    assert.equal(still.st.writes.length, 1);
    const lag = await run({ action: 'delete', execute: true }, { rows: [single()], lag: 2 });
    assert.deepEqual([lag.it.outcome, lag.it.readBack.reads, lag.it.readBack.matched], ['ACCEPTED_UNVERIFIED', 3, ['listed']]);
    const notStarted = await run({ action: 'delete', execute: true }, { rows: [limited({ ...BEFORE, status: 0 })] });
    assert.equal(notStarted.st.writes.length, 1, 'a 限时抢购 that has not started can be deleted');
    const ended = await run({ action: 'delete', execute: true }, { rows: [limited({ ...AFTER, status: 3 })] });
    assert.equal(ended.st.writes.length, 1, 'an ended one too');
    const started = await run({ action: 'delete', execute: true }, { rows: [limited({ status: 1 })] });
    assert.deepEqual([started.it.outcome, started.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(started.it.detail, /限时抢购活动开始后不能暂停、删除、修改活动时间/);
});

test('delete: the platform\'s no is FAILED with its words; a lost answer is INDETERMINATE and the list is not read as if it had been; no body goes with the DELETE whatever happens', async () => {
    const no = await run({ action: 'delete', execute: true }, { rows: [single()], answer: { code: 500, success: false, msg: '促销不存在' } });
    assert.deepEqual([no.it.outcome, no.out.exitCode, seq(no.h).length], ['FAILED', 1, 2]);
    assert.match(no.it.detail, /the platform said no: 促销不存在/);
    const p = platform({ rows: [single()] });
    const ctx = harness(p.handler).ctx;
    const t = {
        request: async (request) => {
            if (request.method === 'DELETE') return { sent: true, networkError: true, status: 0, text: '' };
            const u = new URL(request.url);
            const entry = { method: request.method, pathname: u.pathname, search: u.search, rawBody: request.body ?? null, headers: {}, body: null, query: Object.fromEntries(u.searchParams) };
            return { sent: true, status: 200, text: JSON.stringify(p.handler(entry)), responseURL: request.url, contentType: 'application/json' };
        },
        close() {},
    };
    const out = await cmd.run({ 'group-id': GID, action: 'delete', execute: true }, { ...ctx, transportFactory: () => t });
    assert.equal(out.result.items[0].outcome, 'INDETERMINATE');
    assert.match(out.result.items[0].detail, /Read the object back before sending again; do not re-send/);
    assert.equal(out.exitCode !== 0, true);
});

// ════════ the command: 结束 a 定金预售 ════════

test('end a running 定金预售: the active tab, ONE PUT {action: offline} with the id in the path, the lists again → VERIFIED_SUCCESS (status 2 read back); the confirm text of a running presale', async () => {
    const { r, it, h, st, out } = await run({ action: 'end', execute: true }, { presale: [presaleRow({ status: 1 })] });
    assert.deepEqual(seq(h), ['GET promotion/group/display', `PUT promotion/group/${GID}/active_new`, 'GET promotion/group/display', 'GET promotion/group/display']);
    const q = h.seen[0].query;
    assert.deepEqual([q.group_keyword, q.tool_code, q.active, q.valid, q.page_no, q.page_size, q.status], [GID, 'presale', 'true', 'true', '1', '10', undefined]);
    assert.equal(h.seen[1].rawBody, '{"action":"offline"}');
    // the read-back: the row has left the active tab, so the ended tab is read and has it with status 2
    assert.equal(h.seen[3].query.status, '2');
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.targetId], ['VERIFIED_SUCCESS', 0, 1, GID]);
    assert.deepEqual(it.readBack.matched, ['ended']);
    assert.deepEqual(it.state.status, { before: { value: 1, name: '进行中' }, after: { value: 2, name: '已结束' } });
    assert.deepEqual(it.state.confirm, { title: '确定结束活动吗？', text: `结束后已付定金的商品仍需履行定金预售承诺；确定结束${ACT_NAME}吗？`, nameKnown: true });
    assert.equal('undo' in it, false, '结束 cannot be put back');
    assert.equal(r.summary.overall, 'VERIFIED');
    assert.equal(JSON.stringify(r).includes('SELLER-ID-77'), false);
    // a presale not started yet: the other confirm text
    const early = await run({ action: 'end', execute: true }, { presale: [presaleRow({ status: 0 })] });
    assert.deepEqual(early.it.state.confirm, { title: '确定结束活动吗？', text: `确认结束${ACT_NAME}吗？`, nameKnown: true });
});

test('end: already ended (found in the history tab) → NO_CHANGE_NEEDED; not in either tab → STATE_CONFLICT; a status the page does not describe → SCHEMA_MISMATCH; ok and nothing done → ACCEPTED_UNVERIFIED', async () => {
    const ended = await run({ action: 'end', execute: true }, { presale: [presaleRow({ status: 2 })] });
    assert.deepEqual([ended.it.outcome, ended.st.writes.length, ended.out.exitCode], ['NO_CHANGE_NEEDED', 0, 0]);
    assert.deepEqual(seq(ended.h).length, 2, 'the active tab, then the ended tab');
    const none = await run({ action: 'end', execute: true }, { presale: [] });
    assert.deepEqual([none.it.outcome, none.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(none.it.detail, /NOT_FOUND/);
    const odd = await run({ action: 'end', execute: true }, { presale: [presaleRow({ status: 7 })] });
    assert.deepEqual([odd.it.outcome, odd.it.notSent, odd.st.writes.length], ['FAILED', true, 0]);
    assert.match(odd.it.detail, /a 定金预售 row: status is not one of/);
    const nothing = await run({ action: 'end', execute: true }, { presale: [presaleRow({ status: 1 })], apply: 'none' });
    assert.equal(nothing.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(nothing.it.readBack.mismatched, [{ field: 'ended', requested: true, observed: false }]);
    // the platform's no, with a code that asks to continue
    const asked = await run({ action: 'end', execute: true }, { presale: [presaleRow({ status: 1 })], answer: { code: 402, success: false, msg: '已有订单支付了定金，是否继续' } });
    assert.deepEqual([asked.it.outcome, asked.st.writes.length, seq(asked.h).length], ['FAILED', 1, 2]);
    // rows that are JSON text, as the page's helper accepts them
    const p = platform({ presale: [presaleRow({ status: 1 })] });
    const h = harness((r) => {
        const a = p.handler(r);
        if (r.pathname === DISPLAY) a.data.data_list = a.data.data_list.map((x) => JSON.stringify(x));
        return a;
    });
    const text = (await cmd.run({ 'group-id': GID, action: 'end', execute: true }, h.ctx)).result.items[0];
    assert.equal(text.outcome, 'VERIFIED_SUCCESS');
});

// ════════ --show ════════

test('--show reads and sends nothing: the row as the page lists it, what is offered now, the judgement of --action, the confirm text with the name once', async () => {
    const { r, h, out } = await run({ action: 'pause', show: true }, { rows: [single()] });
    assert.deepEqual(seq(h), [LIST]);
    assert.deepEqual([out.exitCode ?? 0, r.mode, r.executed, r.found, r.judgement.verdict, r.offers], [0, 'show', false, true, 'go', ['pause', 'delete']]);
    assert.deepEqual(r.group, describeRow(parsePromotionGroupRow(single()), NOW_S));
    assert.deepEqual(r.confirm, { title: '提示', text: `确定要暂停促销活动：${ACT_NAME}吗？`, nameKnown: true });
    assert.equal(h.seen.every((s) => s.method === 'GET'), true);
    const text = JSON.stringify(r);
    for (const v of Object.values(PERSONAL).flat()) assert.equal(text.includes(String(v)), false, String(v));
    assert.equal(text.split(ACT_NAME).length - 1, 1);
    const lim = await run({ action: 'delete', show: true }, { rows: [limited()] });
    assert.deepEqual([lim.r.judgement.verdict, lim.r.judgement.code, lim.r.offers], ['conflict', 'limited-time-started', []]);
    const same = await run({ action: 'pause', show: true }, { rows: [single({ status: 2 })] });
    assert.deepEqual([same.r.judgement.verdict, same.r.offers], ['no-change', ['continue', 'delete']]);
    const missing = await run({ action: 'pause', show: true }, { rows: [] });
    assert.deepEqual([missing.r.found, missing.r.executed, missing.r.mode, missing.out.exitCode ?? 0], [false, false, 'show', 0]);
    assert.match(missing.r.note, /NOT_FOUND/);
    assert.match(missing.r.note, /nothing was sent$/);
    const presale = await run({ action: 'end', show: true }, { presale: [presaleRow({ status: 1 })] });
    assert.deepEqual([presale.r.object, presale.r.found, presale.r.judgement.verdict, presale.r.group], ['promotion-presale', true, 'go', { kind: 'presale', id: GID, status: 1, statusName: '进行中' }]);
});

test('the command declares the writes it is, and every one is registered', () => {
    assert.deepEqual([...cmd.WRITE_IDS], ['promotion.group.active', 'promotion.group.delete', 'promotion.presale.end']);
    for (const id of cmd.WRITE_IDS) assert.ok(writeEntry(id), id);
    assert.equal(BUSINESS_TYPE.FLASH_SALE_END_TIME, 10);
    assert.equal(typeof cmd.help, 'string');
});
