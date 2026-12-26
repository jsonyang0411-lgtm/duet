// `aftersale-assistant-set` (switch ONE 售后助手 strategy on / off, or delete it) against a simulated platform. Read live 2026-10-13 and relied on: the strategy list (two strategies;
// {success, errorCode, assiatantStrategyList, total}, the platform's spelling). The switch's own answer, what a refusal looks like and what an enabled strategy does to an order are
// the page code's; every value here is fictitious. Asserted: the request the page sends (snake_case), that NOTHING is sent unless the strategy is in the completely read list and the
// page's own rule lets the switch work, what is read back, and every outcome that is not clean.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cmd from '../src/commands/aftersale-assistant-set.mjs';
import { assistantChangeProblem, ASSISTANT_ACTIONS } from '../src/ark/aftersale-forms-write.mjs';
import {
    ACTION_LABEL, ASSISTANT_ACTION_NAMES, ENABLED_STATUS, assistantBody, assistantOptions, judgeAssistant, observedAfter, strategySummary,
} from '../src/ark/aftersale-assistant-set.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, ok, usage } from './support/http-harness.mjs';
import { post, refused } from './support/aftersale-forms-platform.mjs';

const BASE = '/api/edith';
const LIST_PATH = `${BASE}/assistant/query_assistant_strategy`;
const CHANGE = `${BASE}/after-sales/assistant/change`;
const SELLER = 'SELLER-ID-0001';

const strategy = (id, over = {}) => ({
    sellerId: SELLER, strategyId: id, strategyName: `xhs-test 策略${id}`, status: 1, type: 1, strategyTemplateName: '同意退款模板', actionType: 1, actionTypeName: '同意退款申请',
    returnType: 4, returnTypeName: '仅退款', orderStatus: 2, orderStatusName: '待发货', priority: 1, canEdit: true, singleApplyPriceLimit: 5000, singleDayPriceLimit: 20000, singleDayInterceptLimit: 3,
    ...over,
});
const S1 = 1000001;
const S2 = 1000002;
const S3 = 1000003;

/**
 * The simulated platform: the strategy list (paged by page_no / page_size) and the one write. `effect` says what the write does: 'apply' (the list shows it), 'none' (ok and nothing),
 * 'moved' (also changes another strategy). `lag` makes the next N list reads show the old list. `cut` makes the list answers after the write incomplete (total moved).
 */
function platform({ strategies = [strategy(S1), strategy(S2, { status: 2 })], effect = 'apply', lag = 0, answer, data, cut = false, listAnswer } = {}) {
    const st = { rows: strategies.map((s) => ({ ...s })), old: null, stale: 0, writes: [], listReads: 0, written: false };
    const handler = (r) => {
        if (r.pathname === LIST_PATH) {
            st.listReads += 1;
            if (listAnswer) return listAnswer;
            const rows = st.stale > 0 && st.old ? st.old : st.rows;
            if (st.stale > 0) st.stale -= 1;
            const page = Number(r.query.page_no);
            const size = Number(r.query.page_size);
            const slice = rows.slice((page - 1) * size, page * size);
            return ok({ success: true, errorCode: 0, assiatantStrategyList: st.written && cut ? slice.slice(0, 1) : slice, total: st.written && cut ? rows.length + 1 : rows.length });
        }
        if (r.method === 'POST' && r.pathname === CHANGE) {
            st.writes.push({ body: r.body, rawBody: r.rawBody, headers: r.headers });
            if (answer) return answer;
            st.old = st.rows.map((s) => ({ ...s }));
            st.stale = lag;
            st.written = true;
            if (effect !== 'none') {
                const row = st.rows.find((s) => s.strategyId === r.body.strategy_id);
                if (row) {
                    if (r.body.change_status_type === 3) st.rows = st.rows.filter((s) => s !== row);
                    else row.status = r.body.change_status_type === 1 ? 1 : 2;
                }
                if (effect === 'moved') { const other = st.rows.find((s) => s.strategyId !== r.body.strategy_id); if (other) other.status = other.status === 1 ? 2 : 1; }
            }
            return ok(data === undefined ? {} : data);
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
const run = async (opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run({ strategy: String(S2), action: 'enable', ...opts }, h.ctx);
    return { out, r: out.result, it: out.result.items[0], h, st: p.st };
};
const seqOf = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/', '')}`);

// ════════ the pure parts ════════

test('assistantOptions: the strategy is digits (no leading zero, a whole safe number), the action one of enable / disable / delete; the last of a repeated option', () => {
    assert.deepEqual(assistantOptions({ strategy: '1000001', action: 'enable' }), { strategy: 1000001, action: 'enable' });
    assert.deepEqual(assistantOptions({ strategy: ['1', ' 2000002 '], action: ' delete ' }), { strategy: 2000002, action: 'delete' });
    assert.equal(assistantOptions({ strategy: '9007199254740991', action: 'disable' }).strategy, 9007199254740991);
    for (const [o, re] of [
        [{ action: 'enable' }, /--strategy takes a strategy id/], [{ strategy: '', action: 'enable' }, /--strategy takes a strategy id/], [{ strategy: '0', action: 'enable' }, /--strategy takes a strategy id/],
        [{ strategy: '012', action: 'enable' }, /--strategy takes a strategy id/], [{ strategy: '-5', action: 'enable' }, /--strategy takes a strategy id/], [{ strategy: '1.5', action: 'enable' }, /--strategy takes a strategy id/],
        [{ strategy: '1e3', action: 'enable' }, /--strategy takes a strategy id/], [{ strategy: '9007199254740993', action: 'enable' }, /--strategy takes a strategy id/], [{ strategy: '1'.repeat(19), action: 'enable' }, /--strategy takes a strategy id/],
        [{ strategy: '1' }, /--action is required: enable .* \| disable .* \| delete/], [{ strategy: '1', action: 'ENABLE' }, /--action is required/], [{ strategy: '1', action: 'on' }, /--action is required/],
        [{ strategy: '1', action: ['enable', 'delete'] }, /--action is required/],
    ]) assert.throws(() => assistantOptions(o), (e) => usage(e) && re.test(e.message), JSON.stringify(o));
    assert.throws(() => assistantOptions({ strategy: 0, action: 'enable' }), (e) => usage(e) && /got "0"/.test(e.message), 'a zero is reported as given, not as nothing');
    assert.deepEqual(ASSISTANT_ACTION_NAMES, ['enable', 'disable', 'delete']);
    assert.deepEqual(Object.values(ASSISTANT_ACTIONS), [1, 2, 3]);
    for (const n of ASSISTANT_ACTION_NAMES) assert.ok(ACTION_LABEL[n].length > 10, n);
});

test('assistantBody: {strategy_id, change_status_type} in snake_case, the type 1 / 2 / 3 of the page\'s own switch and delete', () => {
    assert.deepEqual(assistantBody(S1, 'enable'), { strategy_id: S1, change_status_type: 1 });
    assert.deepEqual(assistantBody(S1, 'disable'), { strategy_id: S1, change_status_type: 2 });
    assert.deepEqual(assistantBody(S1, 'delete'), { strategy_id: S1, change_status_type: 3 });
    assert.deepEqual(Object.keys(assistantBody(S1, 'enable')), ['strategy_id', 'change_status_type']);
});

test('strategySummary: the row\'s own words — no seller id, no type table keys that are not shown', () => {
    const s = strategySummary(strategy(S1, { mystery: 1, version: 7 }));
    assert.equal('sellerId' in s, false);
    assert.equal('mystery' in s, false);
    assert.equal('version' in s, false);
    assert.deepEqual(Object.keys(s), ['strategyId', 'strategyName', 'status', 'canEdit', 'type', 'strategyTemplateName', 'actionTypeName', 'returnTypeName', 'orderStatusName', 'priority',
        'singleApplyPriceLimit', 'singleDayPriceLimit', 'singleDayInterceptLimit']);
    assert.deepEqual(strategySummary({ strategyId: 5, status: 1 }), { strategyId: 5, status: 1 });
    assert.equal(ENABLED_STATUS, 1);
});

test('judgeAssistant: an incomplete list or a missing strategy is a conflict; enabling an enabled strategy (or disabling a disabled one) is already done; the page\'s switch is disabled for an uneditable strategy that is off', () => {
    const on = strategy(S1);
    const off = strategy(S2, { status: 2 });
    const base = { strategy: S1, listComplete: true };
    assert.match(judgeAssistant({ row: on, ...base, listComplete: false, action: 'enable' }).conflict, /could not be read completely/);
    assert.match(judgeAssistant({ row: null, ...base, action: 'enable' }).conflict, /has no strategy 1000001.*nothing was sent/);
    // already done
    assert.deepEqual(judgeAssistant({ row: on, ...base, action: 'enable' }), { atDesired: true });
    assert.deepEqual(judgeAssistant({ row: off, ...base, action: 'disable' }), { atDesired: true });
    // a status other than 1 is "off" as the page shows it
    assert.deepEqual(judgeAssistant({ row: strategy(S1, { status: 0 }), ...base, action: 'disable' }), { atDesired: true });
    assert.deepEqual(judgeAssistant({ row: strategy(S1, { status: 7 }), ...base, action: 'disable' }), { atDesired: true });
    // enable
    const en = judgeAssistant({ row: off, ...base, action: 'enable' });
    assert.deepEqual(en.body, { strategy_id: S1, change_status_type: 1 });
    assert.deepEqual(en.requested, { strategyId: S1, enabled: true });
    assert.deepEqual(en.info, { action: 'enable', statusBefore: 2, enabledBefore: false, canEdit: true });
    assert.match(judgeAssistant({ row: strategy(S2, { status: 2, canEdit: false }), ...base, action: 'enable' }).conflict, /switch is disabled for strategy 1000001: canEdit is false and it is not on/);
    assert.equal(judgeAssistant({ row: strategy(S2, { status: 2, canEdit: undefined }), ...base, action: 'enable' }).conflict, undefined, 'no canEdit: the page tests `false === canEdit`, which an absent value is not');
    assert.equal(judgeAssistant({ row: strategy(S2, { status: 2, canEdit: undefined }), ...base, action: 'enable' }).info.canEdit, null);
    // disable and delete work whatever canEdit says
    const dis = judgeAssistant({ row: strategy(S1, { canEdit: false }), ...base, action: 'disable' });
    assert.deepEqual([dis.body, dis.requested], [{ strategy_id: S1, change_status_type: 2 }, { strategyId: S1, enabled: false }]);
    assert.deepEqual(dis.info, { action: 'disable', statusBefore: 1, enabledBefore: true, canEdit: false }, 'canEdit false is stated, not "not known"');
    const del = judgeAssistant({ row: strategy(S1, { canEdit: false }), ...base, action: 'delete' });
    assert.deepEqual([del.body, del.requested], [{ strategy_id: S1, change_status_type: 3 }, { strategyId: S1, listed: false }]);
    assert.equal(judgeAssistant({ row: off, ...base, action: 'delete' }).requested.listed, false, 'a disabled strategy can be deleted; delete is never "already done"');
});

test('observedAfter: enable / disable read the row\'s on / off, delete reads whether it is still listed; a strategy that is not listed after enable / disable states no on / off', () => {
    const rows = [strategy(S1), strategy(S2, { status: 2 })];
    assert.deepEqual(observedAfter(rows, S1, 'enable'), { strategyId: S1, enabled: true });
    assert.deepEqual(observedAfter(rows, S2, 'enable'), { strategyId: S2, enabled: false });
    assert.deepEqual(observedAfter(rows, S2, 'disable'), { strategyId: S2, enabled: false });
    assert.deepEqual(observedAfter(rows, S3, 'enable'), { strategyId: S3 });
    assert.deepEqual(observedAfter(rows, S1, 'delete'), { strategyId: S1, listed: true });
    assert.deepEqual(observedAfter(rows, S3, 'delete'), { strategyId: S3, listed: false });
});

// ════════ the registry ════════

test('the registry: the body is {strategy_id, change_status_type} — a whole-number id, 1 / 2 / 3 — and nothing else; every continue flag is refused', () => {
    const good = { strategy_id: S1, change_status_type: 1 };
    for (const t of [1, 2, 3]) assert.equal(assertWriteRequest(post(CHANGE, { ...good, change_status_type: t }), 'aftersale.assistant.change').id, 'aftersale.assistant.change');
    assert.equal(assertWriteRequest(post(CHANGE, JSON.stringify(good)), 'aftersale.assistant.change').id, 'aftersale.assistant.change');
    const cases = [
        [{ ...good, change_status_type: 0 }, /change_status_type must be 1/, 'zero'], [{ ...good, change_status_type: 4 }, /change_status_type must be 1/, 'four'], [{ ...good, change_status_type: '1' }, /change_status_type must be 1/, 'text'],
        [{ ...good, change_status_type: null }, /change_status_type must be 1/, 'null'], [{ strategy_id: S1 }, /change_status_type must be 1/, 'no type'],
        [{ ...good, strategy_id: '1000001' }, /strategy_id must be the strategy's whole-number id/, 'a text id'], [{ ...good, strategy_id: 0 }, /strategy_id must be/, 'zero'], [{ ...good, strategy_id: -1 }, /strategy_id must be/, 'negative'],
        [{ ...good, strategy_id: 1.5 }, /strategy_id must be/, 'a fraction'], [{ change_status_type: 1 }, /strategy_id must be/, 'no id'],
        [{ ...good, strategyId: S1 }, /the body carries strategyId/, 'camelCase beside'], [{ strategyId: S1, changeStatusType: 1 }, /the body carries strategyId/, 'camelCase only'],
        [{ ...good, ignore_warning: true }, /continue \/ bypass flag/, 'a flag'], [{ ...good, force: true }, /continue \/ bypass flag/, 'force'], [{ ...good, name: 'x' }, /the body carries name/, 'an extra key'],
    ];
    for (const [body, re, why] of cases) assert.throws(() => assertWriteRequest(post(CHANGE, body), 'aftersale.assistant.change'), (e) => refused(e) && re.test(e.message), why);
    assert.throws(() => assertWriteRequest({ method: 'GET', url: `https://ark.xiaohongshu.com${CHANGE}` }, 'aftersale.assistant.change'), refused);
    assert.throws(() => assertWriteRequest(post(CHANGE, '[1]'), 'aftersale.assistant.change'), refused);
    assert.throws(() => assertWriteRequest(post(`${BASE}/after-sales/assistant/create`, good), 'aftersale.assistant.change'), refused, 'another path under this id');
    assert.equal(assistantChangeProblem(good), null);
});

test('the registry entry: money, undo is the same write reversed, read by aftersale-assistant, not a registered read; the page code is named', () => {
    const e = writeEntry('aftersale.assistant.change');
    assert.deepEqual([e.risk, e.undo, e.read, e.live, e.method, e.path, e.keys], ['money', 'self', 'aftersale-assistant', null, 'POST', CHANGE, ['strategy_id', 'change_status_type']]);
    assert.equal(typeof e.check, 'function');
    assert.match(e.note, /自动退款/);
    assert.match(e.evidence, /11194/);
    assert.equal(isReadRequest('POST', CHANGE, JSON.stringify({ strategy_id: S1, change_status_type: 1 })), false);
    assert.deepEqual(cmd.WRITE_IDS, ['aftersale.assistant.change']);
});

// ════════ the command ════════

test('preview: the exact request, nothing read, nothing sent; enable says what an enabled strategy does', async () => {
    const x = await run({}, {});
    assert.deepEqual([x.h.seen.length, x.r.executed, x.r.summary.overall, x.r.write.id, x.r.write.risk, x.r.write.undo, x.out.exitCode], [0, false, 'PREVIEW_ONLY', 'aftersale.assistant.change', 'money', 'self', 0]);
    assert.deepEqual(x.it.request.body, { strategy_id: S2, change_status_type: 1 });
    assert.match(x.r.moves, /^MONEY, standing: an enabled strategy handles matching after-sales orders by itself — refunds included/);
    assert.match(x.r.note, /an enabled strategy acts on matching after-sales orders by itself, refunds included/);
    const d = await run({ action: 'disable' }, {});
    assert.deepEqual(d.it.request.body, { strategy_id: S2, change_status_type: 2 });
    assert.match(d.r.moves, /^stops the strategy handling new orders/);
    assert.equal(/refunds included/.test(d.r.note), false);
    const del = await run({ action: 'delete' }, {});
    assert.deepEqual(del.it.request.body, { strategy_id: S2, change_status_type: 3 });
    assert.match(del.r.moves, /removes the strategy; not undone/);
});

test('execute enable: the list read completely, ONE POST of {strategy_id, change_status_type: 1}, the list again → VERIFIED_SUCCESS (the row is on), with the undo and the strategy\'s own words', async () => {
    const { r, it, h, st, out } = await run({ execute: true }, {});
    assert.deepEqual(seqOf(h), ['GET assistant/query_assistant_strategy', 'POST after-sales/assistant/change', 'GET assistant/query_assistant_strategy']);
    assert.deepEqual([h.seen[0].query.page_no, h.seen[0].query.page_size], ['1', '50'], 'the page\'s biggest page size');
    const sent = h.seen[1];
    assert.equal(sent.rawBody, JSON.stringify({ strategy_id: S2, change_status_type: 1 }));
    assert.equal('bill-type' in sent.headers, false);
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.targetId, r.summary.overall], ['VERIFIED_SUCCESS', 0, 1, String(S2), 'VERIFIED']);
    assert.deepEqual(it.readBack.matched, ['strategyId', 'enabled']);
    assert.deepEqual([it.readBack.mismatched, it.readBack.unverified, it.readBack.cannotVerify ?? []], [[], [], []]);
    assert.equal(it.state.strategy.status, 2);
    assert.equal(it.state.after.status, 1);
    assert.equal(it.state.listComplete, true);
    assert.equal(it.undo, `xhs aftersale-assistant-set --strategy ${S2} --action disable --execute`);
    assert.equal(h.notes.some((n) => /\[CONFIRM\] strategy 1000002 \(xhs-test 策略1000002\): 启用.* — it will handle matching after-sales orders by itself, refunds included/.test(n)), true);
});

test('execute disable and delete: VERIFIED_SUCCESS (not on / no longer listed); disable undoes with enable, delete has no undo', async () => {
    const dis = await run({ strategy: String(S1), action: 'disable', execute: true }, {});
    assert.deepEqual([dis.it.outcome, dis.it.readBack.matched, dis.st.writes[0].body], ['VERIFIED_SUCCESS', ['strategyId', 'enabled'], { strategy_id: S1, change_status_type: 2 }]);
    assert.equal(dis.it.undo, `xhs aftersale-assistant-set --strategy ${S1} --action enable --execute`);
    const del = await run({ strategy: String(S1), action: 'delete', execute: true }, {});
    assert.deepEqual([del.it.outcome, del.it.readBack.matched, del.st.writes[0].body], ['VERIFIED_SUCCESS', ['strategyId', 'listed'], { strategy_id: S1, change_status_type: 3 }]);
    assert.equal('undo' in del.it, false);
    assert.equal(del.it.state.after, null, 'a deleted strategy is not listed');
});

test('the list is read page by page until complete (a second page is asked for); the strategy on the second page is found', async () => {
    const many = Array.from({ length: 51 }, (_, i) => strategy(2000000 + i, { status: 2 }));
    const { it, h, st } = await run({ strategy: '2000050', execute: true }, { strategies: many });
    assert.equal(it.outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(h.seen.filter((s) => s.pathname === LIST_PATH).map((s) => s.query.page_no), ['1', '2', '1', '2']);
    assert.equal(st.writes.length, 1);
});

test('a list longer than the 50 pages the command reads is not complete: nothing is sent', async () => {
    const huge = Array.from({ length: 50 * 50 + 1 }, (_, i) => strategy(3000000 + i, { status: 2 }));
    const { it, st, h } = await run({ strategy: '3000000', execute: true }, { strategies: huge });
    assert.deepEqual([it.outcome, st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(it.detail, /the strategy list could not be read completely/);
    assert.equal(h.seen.filter((s) => s.pathname === LIST_PATH).length, 50);
});

test('already at the state asked → NO_CHANGE_NEEDED, exit 0, the list read once and nothing sent', async () => {
    for (const [strategyId, action] of [[S1, 'enable'], [S2, 'disable']]) {
        const { it, st, h, out } = await run({ strategy: String(strategyId), action, execute: true }, {});
        assert.deepEqual([it.outcome, out.exitCode, st.writes.length, seqOf(h)], ['NO_CHANGE_NEEDED', 0, 0, ['GET assistant/query_assistant_strategy']], action);
        assert.equal(h.notes.some((n) => /\[CONFIRM\]/.test(n)), false, 'nothing is announced as about to be sent');
    }
});

test('nothing is sent unless the strategy is in the completely read list and the page\'s switch can work: not listed, an uneditable strategy that is off, an incomplete list — STATE_CONFLICT, no POST', async () => {
    const cases = [
        [{ strategy: '999' }, {}, /has no strategy 999/, 'not listed'],
        [{}, { strategies: [strategy(S1), strategy(S2, { status: 2, canEdit: false })] }, /switch is disabled for strategy 1000002: canEdit is false and it is not on/, 'uneditable and off'],
    ];
    for (const [opts, cfg, re, why] of cases) {
        const { it, st, out } = await run({ ...opts, execute: true }, cfg);
        assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['STATE_CONFLICT', 0, 1], why);
        assert.match(it.detail, /^nothing was sent: /, why);
        assert.match(it.detail, re, why);
    }
    // an uneditable strategy that is on can still be turned off and deleted
    const off = await run({ strategy: String(S1), action: 'disable', execute: true }, { strategies: [strategy(S1, { canEdit: false })] });
    assert.equal(off.it.outcome, 'VERIFIED_SUCCESS');
    const del = await run({ strategy: String(S1), action: 'delete', execute: true }, { strategies: [strategy(S1, { canEdit: false })] });
    assert.equal(del.it.outcome, 'VERIFIED_SUCCESS');
});

test('what cannot be read is refused before sending (FAILED, not sent), never guessed: a list that is not a list, a total that is missing, a strategy of a changed shape, a list that is not success', async () => {
    const cases = [
        [{ listAnswer: ok({ success: true, errorCode: 0, total: 2 }) }, /has no assiatantStrategyList/],
        [{ listAnswer: ok({ success: true, errorCode: 0, assiatantStrategyList: [] }) }, /has no numeric total/],
        [{ listAnswer: ok({ success: false, errorCode: 0, assiatantStrategyList: [], total: 0 }) }, /inner answer is not success true \/ errorCode 0/],
        [{ listAnswer: ok({ success: true, errorCode: 5, assiatantStrategyList: [], total: 0 }) }, /inner answer is not success true \/ errorCode 0/],
        [{ listAnswer: ok({ success: true, errorCode: 0, assiatantStrategyList: [{ strategyId: 'x' }], total: 1 }) }, /has no number strategyId/],
        [{ listAnswer: ok({ success: true, errorCode: 0, assiatantStrategyList: [strategy(S1), strategy(S1)], total: 2 }) }, /listed twice/],
    ];
    for (const [cfg, re] of cases) {
        const { it, st, out } = await run({ execute: true }, cfg);
        assert.deepEqual([it.outcome, it.notSent, st.writes.length, out.exitCode], ['FAILED', true, 0, 1], JSON.stringify(cfg).slice(0, 80));
        assert.match(it.detail, /^not sent: the current state could not be read \(/);
        assert.match(it.detail, re);
    }
});

test('a platform that says ok and does nothing → ACCEPTED_UNVERIFIED with what was seen, the list re-read without re-sending; a lagging list is read again; another strategy that moved is not mine to claim', async () => {
    const none = await run({ execute: true }, { effect: 'none' });
    assert.deepEqual([none.it.outcome, none.st.writes.length, none.out.exitCode, none.h.sleeps, none.r.summary.overall], ['ACCEPTED_UNVERIFIED', 1, 1, [2000, 2000, 2000], 'UNCERTAIN']);
    assert.deepEqual(none.it.readBack.mismatched, [{ field: 'enabled', requested: true, observed: false }]);
    assert.match(none.it.detail, /read back differently: enabled/);
    assert.match(none.it.recheck, /^xhs aftersale-assistant --view strategies .* read before sending anything again/);
    assert.equal(none.it.undo, `xhs aftersale-assistant-set --strategy ${S2} --action disable --execute`, 'the undo is still named: the request may have taken effect');
    const lag = await run({ execute: true }, { lag: 2 });
    assert.deepEqual([lag.it.outcome, lag.st.writes.length, lag.h.sleeps], ['VERIFIED_SUCCESS', 1, [2000, 2000]]);
    // a delete that did not take: still listed
    const stay = await run({ strategy: String(S1), action: 'delete', execute: true }, { effect: 'none' });
    assert.deepEqual([stay.it.outcome, stay.it.readBack.mismatched], ['ACCEPTED_UNVERIFIED', [{ field: 'listed', requested: false, observed: true }]]);
});

test('a list that cannot be read completely after the write is not a read-back: ACCEPTED_UNVERIFIED, nothing claimed', async () => {
    const { it, st } = await run({ execute: true }, { cut: true });
    assert.deepEqual([it.outcome, st.writes.length], ['ACCEPTED_UNVERIFIED', 1]);
    assert.equal(it.state.listComplete, false);
    assert.deepEqual(it.readBack.matched, []);
});

test('the platform\'s no — at the top (FAILED, one request, the undo not offered), inside an ok answer read back all the same, as a second confirmation (its words shown, nothing pressed)', async () => {
    const top = await run({ execute: true }, { answer: { code: -1, success: false, msg: '策略不可启用' } });
    assert.deepEqual([top.it.outcome, top.out.exitCode, top.st.writes.length], ['FAILED', 1, 1]);
    assert.match(top.it.detail, /the platform said no: 策略不可启用/);
    const inner = await run({ execute: true }, { effect: 'none', data: { success: false, message: '策略正在执行' } });
    assert.equal(inner.it.outcome, 'FAILED');
    assert.match(inner.it.detail, /refused the object: 策略正在执行; the read-back shows the requested state was not reached/);
    const both = await run({ execute: true }, { data: { success: false, message: '提示' } });
    assert.equal(both.it.outcome, 'OBSERVED_DESIRED_STATE');
    const dialog = await run({ execute: true }, { answer: { code: 0, success: false, msg: 'ok', data: { reject_dialog: { title: '提示', content: '确认开启', operations: [{ code: 'GO', text: '继续' }] } } } });
    assert.equal(dialog.it.outcome, 'FAILED');
    assert.match(dialog.it.detail, /second confirmation — reject_dialog: 提示 — 确认开启; this tool does not press 继续/);
    assert.equal(dialog.st.writes.length, 1);
});

test('a login that ended stops the run (exit 77) and no second request goes out', async () => {
    const p = platform({});
    const seen = [];
    const { HttpTransport } = await import('../src/http.mjs');
    const { session, NOW } = await import('./support/http-harness.mjs');
    const ctx = {
        env: {}, now: () => NOW, note: () => {}, sleep: async () => {},
        transportFactory: () => new HttpTransport({
            session, note: () => {},
            send: async (r) => {
                const u = new URL(r.url);
                seen.push(`${r.method} ${u.pathname}`);
                if (r.method === 'POST') return { statusCode: 401, headers: {}, body: JSON.stringify({ code: -101, success: false, msg: '登录已过期' }) };
                return { statusCode: 200, headers: {}, body: JSON.stringify(p.handler({ method: r.method, pathname: u.pathname, search: u.search, rawBody: r.body ?? null, headers: r.headers, body: r.body ? JSON.parse(r.body) : null, query: Object.fromEntries(u.searchParams) })) };
            },
        }),
    };
    const out = await cmd.run({ strategy: String(S2), action: 'enable', execute: true }, ctx);
    assert.equal(out.exitCode, 77);
    assert.equal(out.result.items[0].outcome, 'INDETERMINATE');
    assert.equal(seen.filter((s) => s === `POST ${CHANGE}`).length, 1);
});

test('the shop\'s id is never in a result (the list row carries it); every request is made as fulfillmentaftersaleark', async () => {
    const runs = [await run({}, {}), await run({ execute: true }, {}), await run({ execute: true, strategy: String(S1) }, {}), await run({ execute: true }, { effect: 'none' }),
        await run({ execute: true, action: 'delete' }, {}), await run({ execute: true }, { effect: 'moved' })];
    for (const { r } of runs) assert.equal(JSON.stringify(r).includes(SELLER), false);
    const p = platform({});
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (r, o) => { apps.push(o?.app); return request(r, o); };
        return t;
    };
    await cmd.run({ strategy: String(S2), action: 'enable', execute: true }, h.ctx);
    assert.equal(apps.length, 3);
    assert.deepEqual([...new Set(apps)], ['fulfillmentaftersaleark']);
});

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const bad = [{ strategy: undefined }, { strategy: '' }, { strategy: 'abc' }, { strategy: '0' }, { action: undefined }, { action: 'both' }];
    for (const o of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ strategy: String(S1), action: 'enable', ...o, execute: true }, h.ctx), usage, JSON.stringify(o));
        assert.equal(h.seen.length, 0);
    }
    for (const via of [{ opts: { transport: 'http' }, env: {} }, { opts: {}, env: { XHS_TRANSPORT: 'http' } }]) {
        for (const action of ['enable', 'disable', 'delete']) {
            const h = harness(() => { throw new Error('nothing should be sent'); });
            h.ctx.env = via.env;
            await assert.rejects(() => cmd.run({ strategy: String(S1), action, execute: true, ...via.opts }, h.ctx), usage, action);
            assert.deepEqual([h.seen.length, h.notes], [0, []]);
        }
    }
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; --transport http is refused; the command is listed with its warning', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['aftersale-assistant-set'], ['aftersale-assistant-set', '--strategy', '1'], ['aftersale-assistant-set', '--strategy', 'x', '--action', 'enable'],
            ['aftersale-assistant-set', '--strategy', '1', '--action', 'both'], ['aftersale-assistant-set', '--strategy', '1', '--action', 'enable', '--bogus']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['aftersale-assistant-set', '--strategy', '1000001', '--action', 'delete'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.deepEqual(JSON.parse(pre.stdout).items[0].request.body, { strategy_id: 1000001, change_status_type: 3 });
        assert.equal(chrome.count(), 0);
        const http = await cli(['aftersale-assistant-set', '--strategy', '1000001', '--action', 'enable', '--execute', '--transport', 'http'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(http.code, 2);
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  aftersale-assistant-set /);
        assert.match((await cli(['aftersale-assistant-set', '--help'], {})).stdout, /--action <a>/);
    } finally { await chrome.close(); }
});
