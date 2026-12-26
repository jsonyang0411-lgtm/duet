// `activity-delegate` (the 大促长周期报名 / 托管 of one plan: enrol, edit the presets, withdraw, list the records) against a simulated platform whose plan, protocol check, plan pool and
// empty record list have the shapes real reads showed on 2026-10-13 (a record row has never been seen: the rows below are the page code's). Asserted: the bodies are the page's (the
// enrolment and the batch withdrawal are long tasks in snake_case, the edit and the single withdrawal are camelCase POSTs), prices go in 分, the agreement is never signed on the way,
// the gates stop a run before anything is sent, the records are read back, and a standing instruction is described as one.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    delegateEnrollExtraProblem, delegatePriceEditProblem, delegateWithdrawBatchExtraProblem, delegateWithdrawProblem, dialogOfAnswer,
} from '../src/ark/activity-enroll-common.mjs';
import {
    delegateEnrollBody, judgeDelegateEdit, judgeDelegateEnroll, judgeDelegatePlan, judgeDelegateWithdraw, observedRecord, parseDelegateRecords, parsePlanPoolItem, planPoolLookupBody,
    presetPriceProblem, priceEditBody, priceEditRefusal, recordListBody, recordsOfTarget, withdrawBatchBody, withdrawBody, withdrawRefusal,
} from '../src/ark/activity-delegate.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import * as cmd from '../src/commands/activity-delegate.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, ok, session, usage } from './support/http-harness.mjs';
import { HttpTransport } from '../src/http.mjs';
import { XhsError } from '../src/errors.mjs';
import { dryExecute } from '../tools/dry-execute.mjs';

const SHAPES = JSON.parse(fs.readFileSync(new URL('./fixtures/activity-enroll-shapes.json', import.meta.url), 'utf8'));
const PLAN = 700123;
const ITEM = 'item-0000000000000000000001';
const SKU = 'sku-00000000000000000000001';
const SKU2 = 'sku-00000000000000000000002';
const PREFIX = '/api/edith/campaign';
const SUBMIT = '/api/edith/long_task/task/submit';
const DETAIL = '/api/edith/long_task/task/detail';
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;

const recordRow = (over = {}) => ({
    recordId: 'rec-0000000000000000001', planId: PLAN, targetId: SKU, skuId: SKU, newItemId: ITEM, targetType: 1, targetName: 'PRIVATE-SKU-NAME', cover: 'https://img.example/x.png', price: 350,
    delegateState: 1, delegateStateReason: '', presetPromotionPrice: 300, presetDetailPrice: 270, submitPrice: 300, estimatedDetailPrice: 310,
    enrollStateItem: { enrollState: 200, price: 350, targetName: 'PRIVATE-SKU-NAME', enrollFailureReason: '' }, ...over,
});

/**
 * One plan (with its agreement), its pool (one item with SKUs), and the seller's records. The enrolment task adds a record per submitted SKU with the presets in 元 (the page code's unit);
 * the batch withdrawal and the single one set state 2; the edit changes the presets. `ignore` makes the platform say ok and do nothing; `lag` shows the old records for that many reads.
 */
function platform({
    plan, signed = true, skus, records = [], ignore = false, taskAnswers, editAnswer, withdrawAnswer, submit, lag = 0, pageSize = 20, listTotal,
} = {}) {
    const st = {
        records: records.map((r) => ({ ...r })), writes: [], polls: 0, listReads: 0, old: null, stale: 0, planReads: 0, signWrites: 0,
    };
    const answers = taskAnswers ?? [{ status: 3, result: { success: true, msg: 'Finished', extra_json: '{"successCount":1,"failureCount":0}' } }];
    const planRow = plan === undefined ? SHAPES.plan : plan;
    const poolSkus = skus ?? [
        { skuId: SKU, skuName: 'PRIVATE-SKU-NAME', price: '350', stock: 93, signUp: false, last30dMinDetailPrice: '350' },
        { skuId: SKU2, skuName: 'PRIVATE-SKU-NAME-2', price: '420', stock: 12, signUp: true, last30dMinDetailPrice: '420' },
    ];
    const live = () => (st.stale > 0 && st.old ? st.old : st.records);
    const handler = (r) => {
        if (r.pathname === `${PREFIX}/delegate/info/detail`) { st.planReads += 1; return planRow === null ? { code: 0, success: true, msg: 'ok', data: null } : ok(planRow); }
        if (r.pathname === `${PREFIX}/delegate/protocal/sign/check`) return ok({ signed, content: 'https://agree.example/terms/1' });
        if (r.pathname === `${PREFIX}/delegate/protocal/sign`) { st.signWrites += 1; return ok({}); }
        if (r.pathname === `${PREFIX}/delegate/plan/pool-item`) {
            const item = { ...SHAPES.planPoolItem, itemId: ITEM, skuList: poolSkus };
            return r.body.keyword === ITEM ? ok({ total: 1, items: [item] }) : ok({ total: 0, items: [] });
        }
        if (r.pathname === `${PREFIX}/delegate/enroll/record/list`) {
            st.listReads += 1;
            const b = r.body;
            let rows = live().filter((x) => (b.targetId === undefined || x.targetId === b.targetId) && (b.delegateState === undefined || x.delegateState === b.delegateState));
            const total = rows.length;
            rows = rows.slice((b.pageNum - 1) * b.pageSize, b.pageNum * b.pageSize);
            if (st.stale > 0) st.stale -= 1;
            return ok({ records: rows, total: listTotal ?? total, pageNum: b.pageNum, pageSize: b.pageSize });
        }
        if (r.pathname === SUBMIT) {
            st.writes.push({ kind: 'task', body: r.body, headers: r.headers });
            st.old = st.records.map((x) => ({ ...x })); st.stale = lag;
            if (!ignore) {
                if (r.body.task_name === 'batch_create_delegate_items') {
                    for (const it of r.body.input.extra.items) {
                        st.records.push(recordRow({
                            recordId: `rec-${String(st.records.length + 1).padStart(19, '0')}`, targetId: it.target_id, skuId: it.target_id, newItemId: it.new_item_id,
                            presetPromotionPrice: it.preset_promotion_price === undefined ? null : it.preset_promotion_price / 100,
                            presetDetailPrice: it.preset_detail_price === undefined ? null : it.preset_detail_price / 100,
                        }));
                    }
                } else if (r.body.task_name === 'batch_cancel_delegate_item') {
                    for (const id of r.body.input.extra.record_ids) { const rec = st.records.find((x) => x.recordId === id); if (rec) rec.delegateState = 2; }
                }
            }
            return submit ?? ok({ task_id: 'T1' });
        }
        if (r.pathname === DETAIL) { const a = answers[Math.min(st.polls, answers.length - 1)]; st.polls += 1; return ok({ task: { id: 'T1', ...a } }); }
        if (r.pathname === `${PREFIX}/delegate/price/edit`) {
            st.writes.push({ kind: 'edit', body: r.body, headers: r.headers });
            st.old = st.records.map((x) => ({ ...x })); st.stale = lag;
            if (!ignore) {
                const it = r.body.items[0];
                const rec = st.records.find((x) => x.recordId === it.recordId);
                if (rec) {
                    if ('presetPromotionPrice' in it) rec.presetPromotionPrice = it.presetPromotionPrice / 100;
                    if ('presetDetailPrice' in it) rec.presetDetailPrice = it.presetDetailPrice / 100;
                }
            }
            return editAnswer ?? ok({ successCount: 1, failureCount: 0 });
        }
        if (r.pathname === `${PREFIX}/delegate/withdraw`) {
            st.writes.push({ kind: 'withdraw', body: r.body, headers: r.headers });
            st.old = st.records.map((x) => ({ ...x })); st.stale = lag;
            if (!ignore) for (const id of r.body.recordIds) { const rec = st.records.find((x) => x.recordId === id); if (rec) rec.delegateState = 2; }
            return withdrawAnswer ?? ok({ successCount: 1, failureCount: 0 });
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    void pageSize;
    return { st, handler };
}

const transportOf = (handler) => () => new HttpTransport({
    session, note: () => {},
    send: async (r) => {
        const u = new URL(r.url);
        const entry = { method: r.method, pathname: u.pathname, search: u.search, rawBody: r.body ?? null, headers: r.headers, body: r.body ? JSON.parse(r.body) : null, query: Object.fromEntries(u.searchParams) };
        return { statusCode: 200, headers: {}, body: JSON.stringify(handler(entry)) };
    },
});

const run = async (opts, cfg, ctxOver = {}) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    Object.assign(h.ctx, ctxOver);
    const out = await cmd.run({ 'plan-id': String(PLAN), ...opts }, h.ctx);
    return { out, r: out.result, h, st: p.st, it: out.result.items?.[0] };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/', '')}`);
const ENROLL = { action: 'enroll', 'item-id': ITEM, 'sku-id': SKU, 'preset-price': '300', 'preset-detail-price': '270' };
const HOSTED = recordRow();

// ════════ the pure parts ════════

test('the bodies are the page\'s: the record list in its key order with pageNum / pageSize, the pool lookup by keyword, the long tasks in snake_case, the edit and the single withdrawal in camelCase', () => {
    assert.deepEqual(Object.keys(recordListBody({ planId: PLAN, subActivityId: 'sub-0000001', targetId: SKU, state: 1, page: 2, pageSize: 20 })), ['planId', 'subActivityId', 'targetId', 'delegateState', 'pageNum', 'pageSize']);
    assert.deepEqual(recordListBody({ planId: PLAN }), { planId: PLAN, pageNum: 1, pageSize: 10 });
    assert.deepEqual(planPoolLookupBody({ planId: PLAN, itemId: ITEM }), { planId: PLAN, page: 1, perPage: 5, sceneType: 1, keyword: ITEM });
    const enroll = delegateEnrollBody({ planId: PLAN, itemId: ITEM, skuId: SKU, promotionFen: 30000, detailFen: 27000 });
    assert.deepEqual(Object.keys(enroll), ['task_name', 'module_name', 'input', 'subsystem_alias']);
    assert.deepEqual(enroll, {
        task_name: 'batch_create_delegate_items', module_name: 'campaign', subsystem_alias: 'ark',
        input: { extra: { plan_id: PLAN, items: [{ new_item_id: ITEM, target_type: 1, target_id: SKU, preset_promotion_price: 30000, preset_detail_price: 27000 }] } },
    });
    assert.deepEqual(delegateEnrollBody({ planId: PLAN, itemId: ITEM, skuId: SKU }).input.extra.items, [{ new_item_id: ITEM, target_type: 1, target_id: SKU }]);
    assert.deepEqual(priceEditBody({ planId: PLAN, record: { recordId: 'rec-1', targetId: SKU, targetType: 1 }, promotionFen: 25000 }),
        { delegatePlanId: PLAN, items: [{ recordId: 'rec-1', targetId: SKU, targetType: 1, presetPromotionPrice: 25000 }] });
    assert.deepEqual(withdrawBody({ planId: PLAN, recordId: 'rec-1' }), { delegatePlanId: PLAN, recordIds: ['rec-1'] });
    assert.deepEqual(withdrawBatchBody({ planId: PLAN, recordIds: ['rec-1', 'rec-2'] }).input.extra, { plan_id: PLAN, record_ids: ['rec-1', 'rec-2'] });
});

test('parsePlanPoolItem / parseDelegateRecords: the plan pool\'s item with its SKUs and the records, strict where the page is; a delegateState outside 1 / 2 / 3 is a changed answer, not "success"', () => {
    const item = parsePlanPoolItem({ total: 1, items: [SHAPES.planPoolItem] }, ITEM);
    assert.deepEqual(item.skus, [{ skuId: SKU, price: 250, signUp: false }]);
    assert.equal(parsePlanPoolItem({ total: 0, items: [] }, ITEM), null);
    assert.equal(parsePlanPoolItem({ total: 0 }, ITEM), null);
    assert.equal(parsePlanPoolItem({ total: 2, items: [{ itemId: 'someone-else-1', skuList: [] }] }, ITEM), null, 'the keyword search listed other items: this one is not there');
    for (const bad of [null, { items: [] }, { total: 3 }, { total: 1, items: 'x' }, { total: 1, items: [{ itemId: ITEM }] }, { total: 1, items: [{ itemId: ITEM, skuList: [{ skuId: SKU }] }] },
        { total: 1, items: [{ itemId: ITEM, skuList: [{ signUp: false }] }] }]) assert.throws(() => parsePlanPoolItem(bad, ITEM), mismatch, JSON.stringify(bad));

    assert.deepEqual(parseDelegateRecords(SHAPES.recordsEmpty), { total: 0, rows: [] });
    assert.deepEqual(parseDelegateRecords({ total: 0 }), { total: 0, rows: [] });
    const r = parseDelegateRecords({ total: 1, records: [recordRow()] }).rows[0];
    assert.deepEqual([r.recordId, r.targetId, r.skuId, r.itemId, r.targetType, r.state, r.stateName, r.presetPromotionPrice, r.presetDetailPrice, r.price, r.signupState],
        ['rec-0000000000000000001', SKU, SKU, ITEM, 1, 1, '托管成功', 300, 270, 350, 200]);
    assert.equal(r.stateReason, null);
    assert.equal(parseDelegateRecords({ total: 1, records: [recordRow({ delegateStateReason: '0' })] }).rows[0].stateReason, null, 'the page ignores a reason of "0"');
    assert.equal(parseDelegateRecords({ total: 1, records: [recordRow({ delegateState: 3, delegateStateReason: '价格不满足准入门槛' })] }).rows[0].stateReason, '价格不满足准入门槛');
    assert.equal(parseDelegateRecords({ total: 1, records: [recordRow({ presetPromotionPrice: undefined, presetDetailPrice: null })] }).rows[0].presetPromotionPrice, null);
    assert.equal(JSON.stringify(parseDelegateRecords({ total: 1, records: [recordRow()] })).includes('PRIVATE'), false, 'the SKU\'s name is not carried');
    for (const bad of [null, { records: [] }, { total: 2 }, { total: 1, records: 'x' }, { total: 1, records: [5] }, { total: 1, records: [recordRow({ recordId: '' })] },
        { total: 1, records: [recordRow({ targetId: undefined, skuId: undefined })] }, { total: 1, records: [recordRow({ delegateState: 4 })] }, { total: 1, records: [recordRow({ delegateState: '1' })] },
        { total: 1, records: [recordRow({ delegateState: undefined })] }]) assert.throws(() => parseDelegateRecords(bad), mismatch, JSON.stringify(bad));
});

test('presetPriceProblem is the page\'s `ew`: blank is fine; two decimals; above 0; the preset price not above the SKU\'s price (when it is above 0); the 预设到手价 not above the 预设活动价', () => {
    const p = (promotion, detail, skuPrice = 350) => presetPriceProblem({ promotion, detail, skuPrice });
    assert.equal(p(null, null), null);
    assert.equal(p('300', '270'), null);
    assert.equal(p('350', '350'), null, 'equal passes');
    assert.match(p('350.01', null), /预设活动价需≤ ¥350/);
    assert.match(p('300', '300.01'), /预设到手价需≤ ¥300/);
    assert.match(p('300.123', null), /预设活动价仅支持两位小数/);
    assert.match(p('0', null), /预设活动价需大于 ¥0/);
    assert.match(p('abc', null), /预设活动价仅支持两位小数/);
    assert.equal(p('500', null, null), null, 'no known SKU price: no upper bound (the page: the bound applies only when above 0)');
    assert.equal(p('500', null, 0), null);
    assert.equal(p(null, '9999'), null, 'a detail price alone has no bound');
    assert.match(p(null, '0'), /预设到手价需大于 ¥0/);
});

test('the gates as pure functions: the plan (exists, canEnroll, agreement), the SKU (in the pool, not hosted, no live record), the record to edit (one live), the records to withdraw (live ones)', () => {
    const want = { planId: PLAN, itemId: ITEM, skuId: SKU };
    const plan = { canEnroll: true, requireProtocol: true };
    assert.deepEqual(judgeDelegatePlan({ plan, check: { signed: true }, want }), { ok: true });
    assert.deepEqual(judgeDelegatePlan({ plan: { canEnroll: true, requireProtocol: false }, check: { signed: false }, want }), { ok: true });
    assert.match(judgeDelegatePlan({ plan: null, check: null, want }).conflict, /平台没有长周期计划 700123/);
    assert.match(judgeDelegatePlan({ plan: { canEnroll: false, requireProtocol: true }, check: { signed: true }, want }).conflict, /canEnroll 不是 true/);
    assert.match(judgeDelegatePlan({ plan: { canEnroll: 'yes', requireProtocol: true }, check: { signed: true }, want }).conflict, /canEnroll 不是 true/);
    assert.match(judgeDelegatePlan({ plan: { canEnroll: true }, check: { signed: true }, want }).conflict, /没有答 requireProtocol/);
    assert.match(judgeDelegatePlan({ plan, check: { signed: false }, want }).conflict, /xhs activity-sign --what delegate-protocol --plan-id 700123 --execute/);
    assert.match(judgeDelegatePlan({ plan, check: null, want }).conflict, /需要先签协议/);

    const pool = { itemId: ITEM, skus: [{ skuId: SKU, price: 350, signUp: false }, { skuId: SKU2, price: 420, signUp: true }] };
    assert.equal(judgeDelegateEnroll({ pool, liveRecords: [], want }).ok, true);
    assert.match(judgeDelegateEnroll({ pool: null, liveRecords: [], want }).conflict, /不在计划 700123 的「可报名商品」里/);
    assert.match(judgeDelegateEnroll({ pool, liveRecords: [], want: { ...want, skuId: 'sku-missing-0001' } }).conflict, /不在商品.*可报名规格里/);
    assert.match(judgeDelegateEnroll({ pool, liveRecords: [], want: { ...want, skuId: SKU2 } }).conflict, /已托管（signUp 为 true/);
    assert.match(judgeDelegateEnroll({ pool, liveRecords: [{ recordId: 'rec-1', stateName: '托管成功' }], want }).conflict, /已有托管记录 rec-1/);

    const rows = parseDelegateRecords({ total: 3, records: [recordRow(), recordRow({ recordId: 'rec-2', targetId: SKU2, skuId: SKU2, delegateState: 2 }), recordRow({ recordId: 'rec-3', targetId: 'sku-0000000000003', skuId: 'sku-0000000000003', delegateState: 3 })] }).rows;
    assert.equal(judgeDelegateEdit({ plan: {}, rows, want: { planId: PLAN, skuId: SKU } }).record.recordId, 'rec-0000000000000000001');
    assert.match(judgeDelegateEdit({ plan: {}, rows, want: { planId: PLAN, skuId: SKU2 } }).conflict, /没有「托管成功」的记录（只有 撤销托管）/);
    assert.match(judgeDelegateEdit({ plan: {}, rows, want: { planId: PLAN, skuId: 'sku-nothing-00001' } }).conflict, /一条记录都没有/);
    assert.match(judgeDelegateEdit({ plan: {}, rows: [...rows, { ...rows[0], recordId: 'rec-9' }], want: { planId: PLAN, skuId: SKU } }).conflict, /2 条托管成功的记录/);
    assert.match(judgeDelegateEdit({ plan: {}, rows: [{ ...rows[0], targetType: null }], want: { planId: PLAN, skuId: SKU } }).conflict, /没有 targetType/);
    assert.match(judgeDelegateEdit({ plan: null, rows, want: { planId: PLAN, skuId: SKU } }).conflict, /平台没有长周期计划/);
    assert.deepEqual(recordsOfTarget(rows, SKU).map((r) => r.recordId), ['rec-0000000000000000001']);

    assert.deepEqual(judgeDelegateWithdraw({ plan: {}, rows, want: { planId: PLAN, skuId: SKU, recordIds: [] } }).records.map((r) => r.recordId), ['rec-0000000000000000001']);
    assert.deepEqual(judgeDelegateWithdraw({ plan: {}, rows, want: { planId: PLAN, skuId: null, recordIds: ['rec-0000000000000000001'] } }).records.length, 1);
    assert.match(judgeDelegateWithdraw({ plan: {}, rows, want: { planId: PLAN, skuId: null, recordIds: ['rec-2'] } }).conflict, /rec-2（撤销托管） 不是「托管成功」/);
    assert.match(judgeDelegateWithdraw({ plan: {}, rows, want: { planId: PLAN, skuId: null, recordIds: ['rec-nothing'] } }).conflict, /读不到 rec-nothing/);
    assert.match(judgeDelegateWithdraw({ plan: {}, rows, want: { planId: PLAN, skuId: SKU2, recordIds: [] } }).conflict, /没有可撤销的托管/);
});

test('what the platform answers to the edit and the withdrawal: failureCount / failureReasons, successCount; and what a record says in comparable terms (the presets in 分)', () => {
    assert.equal(priceEditRefusal({ successCount: 1, failureCount: 0 }), null);
    assert.equal(priceEditRefusal({ failureCount: 1, failureReasons: { 'rec-1': '预设价高于准入门槛' } }), '预设价高于准入门槛');
    assert.equal(priceEditRefusal({ failureCount: 2, failureReasons: { a: '', b: '  ', c: 'x' } }), 'x');
    assert.equal(priceEditRefusal({ failureCount: 1 }), '部分价格修改失败（平台没有给原因）');
    for (const none of [null, undefined, 'x', [], {}]) assert.equal(priceEditRefusal(none), null);
    assert.equal(withdrawRefusal({ successCount: 1, failureCount: 0 }), null);
    assert.equal(withdrawRefusal({ data: { successCount: 1, failureCount: 0 } }), null);
    assert.match(withdrawRefusal({ successCount: 0, failureCount: 1 }), /成功 0、失败 1/);
    assert.match(withdrawRefusal({ successCount: 0 }), /成功 0/);
    assert.equal(withdrawRefusal({}), null);
    assert.equal(withdrawRefusal(undefined), null);
    assert.deepEqual(observedRecord(null), { hosted: false });
    assert.deepEqual(observedRecord(parseDelegateRecords({ total: 1, records: [recordRow()] }).rows[0]), { hosted: true, presetPromotionFen: 30000, presetDetailFen: 27000 });
    assert.deepEqual(observedRecord(parseDelegateRecords({ total: 1, records: [recordRow({ delegateState: 2, presetPromotionPrice: null, presetDetailPrice: undefined })] }).rows[0]), { hosted: false });
    assert.equal(observedRecord(parseDelegateRecords({ total: 1, records: [recordRow({ presetPromotionPrice: 12.35 })] }).rows[0]).presetPromotionFen, 1235);
});

test('a platform dialog is read from the usual places and shown, never answered: title, text without tags, the buttons; nothing found is null', () => {
    const body = { code: 402, success: false, msg: '请确认', data: { reject_dialog: { title: '二次确认', content: '<p>价格低于近 30 天最低价</p><p>是否继续？</p>', buttons: [{ text: '继续' }, { text: '取消' }] } } };
    const d = dialogOfAnswer(body);
    assert.deepEqual(d.platformDialog, { where: 'data.reject_dialog', title: '二次确认', content: '价格低于近 30 天最低价 是否继续？', buttons: ['继续', '取消'] });
    assert.match(d.detail, /asked for a confirmation \(data\.reject_dialog\): 二次确认 — 价格低于近 30 天最低价 是否继续？; buttons: 继续 \/ 取消/);
    assert.match(d.detail, /never presses it and never sends again/);
    assert.deepEqual(dialogOfAnswer({ data: { dialog: { title: 'T', actions: ['OK', 'No'] } } }).platformDialog.buttons, ['OK', 'No']);
    assert.equal(dialogOfAnswer({ data: { title: 'T', content: 'C' } }).platformDialog.where, 'data');
    assert.equal(dialogOfAnswer({ popup: { content: 'C' } }).platformDialog.where, 'popup');
    assert.equal(dialogOfAnswer({ data: { reject_dialog: { content: 'x'.repeat(1000) } } }).platformDialog.content.length, 401, 'long text is cut');
    for (const none of [null, undefined, 'x', [], {}, { data: null }, { data: { reject_dialog: {} } }, { data: { reject_dialog: { buttons: [] } } }, { data: { items: [] } }]) assert.equal(dialogOfAnswer(none), null, JSON.stringify(none));
});

// ════════ the write guard ════════

const submit = (task, extra) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${SUBMIT}`, body: JSON.stringify({ task_name: task, module_name: 'campaign', subsystem_alias: 'ark', input: { extra } }) });
const post = (path, body) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${PREFIX}${path}`, body: JSON.stringify(body) });

test('the registry holds the enrolment task to {plan_id, items[{new_item_id, target_type: 1, target_id, presets in 分}]} and the withdrawal task to {plan_id, record_ids}', () => {
    const item = { new_item_id: ITEM, target_type: 1, target_id: SKU, preset_promotion_price: 30000, preset_detail_price: 27000 };
    const good = { plan_id: PLAN, items: [item] };
    assert.equal(assertWriteRequest(submit('batch_create_delegate_items', good), 'activity.delegate.enroll').id, 'activity.delegate.enroll');
    assert.equal(assertWriteRequest(submit('batch_create_delegate_items', { plan_id: PLAN, items: [{ new_item_id: ITEM, target_type: 1, target_id: SKU }] }), 'activity.delegate.enroll').id, 'activity.delegate.enroll');
    for (const [bad, re, why] of [
        [{ ...good, plan_id: '700123' }, /plan_id must be/, 'a text plan'], [{ ...good, plan_id: 0 }, /plan_id must be/, 'plan 0'], [{ plan_id: PLAN }, /1 to 10 SKUs/, 'no items'], [{ plan_id: PLAN, items: [] }, /1 to 10 SKUs/, 'empty'],
        [{ ...good, items: [{ ...item, target_type: 2 }] }, /target_type must be 1/, 'target_type 2'], [{ ...good, items: [{ ...item, preset_promotion_price: 300.5 }] }, /whole number of 分/, 'a fractional price'],
        [{ ...good, items: [{ ...item, preset_promotion_price: 0 }] }, /above 0/, 'price 0'], [{ ...good, items: [{ ...item, preset_promotion_price: '30000' }] }, /whole number of 分/, 'a text price'],
        [{ ...good, items: [{ ...item, preset_detail_price: 30001 }] }, /must not exceed preset_promotion_price/, 'detail above promotion'], [{ ...good, items: [item, item] }, /appears twice/, 'a SKU twice'],
        [{ ...good, items: [{ ...item, new_item_id: 'x' }] }, /must be ids/, 'a bad id'], [{ ...good, items: [{ ...item, extra: 1 }] }, /extra/, 'an extra key'],
        [{ ...good, items: Array.from({ length: 11 }, (_, i) => ({ ...item, target_id: `sku-${String(i).padStart(10, '0')}` })) }, /1 to 10 SKUs/, 'eleven SKUs'],
        [{ ...good, force: true }, /continue anyway|never sends/, 'a flag'], [{ ...good, extra: 1 }, /extra/, 'an extra key at the top'],
    ]) assert.throws(() => assertWriteRequest(submit('batch_create_delegate_items', bad), 'activity.delegate.enroll'), (e) => refused(e) && re.test(e.message), why);
    assert.equal(delegateEnrollExtraProblem(good), null);
    // the other task name is another entry
    assert.throws(() => assertWriteRequest(submit('batch_cancel_delegate_item', { plan_id: PLAN, record_ids: ['rec-0000001'] }), 'activity.delegate.enroll'), refused);
    assert.equal(assertWriteRequest(submit('batch_cancel_delegate_item', { plan_id: PLAN, record_ids: ['rec-0000001', 'rec-0000002'] }), 'activity.delegate.withdraw_batch').id, 'activity.delegate.withdraw_batch');
    const rec = (n) => `rec-${String(n).padStart(10, '0')}`;
    assert.equal(assertWriteRequest(submit('batch_cancel_delegate_item', { plan_id: PLAN, record_ids: Array.from({ length: 20 }, (_, i) => rec(i)) }), 'activity.delegate.withdraw_batch').id, 'activity.delegate.withdraw_batch');
    for (const [bad, re, why] of [
        [{ plan_id: PLAN, record_ids: [] }, /1 to 20/, 'none'], [{ plan_id: PLAN, record_ids: Array.from({ length: 21 }, (_, i) => rec(i)) }, /1 to 20/, '21'], [{ plan_id: PLAN, record_ids: ['x'] }, /record ids/, 'a bad id'],
        [{ plan_id: PLAN, record_ids: [rec(1), rec(1)] }, /twice/, 'twice'], [{ plan_id: PLAN, record_ids: [rec(1)], skip_check: true }, /continue anyway|never sends/, 'a flag'], [{ record_ids: [rec(1)] }, /plan_id/, 'no plan'],
    ]) assert.throws(() => assertWriteRequest(submit('batch_cancel_delegate_item', bad), 'activity.delegate.withdraw_batch'), (e) => refused(e) && re.test(e.message), why);
    assert.equal(delegateWithdrawBatchExtraProblem({ plan_id: PLAN, record_ids: [rec(1)] }), null);
    const t = writeEntry('activity.delegate.enroll');
    assert.deepEqual([t.risk, t.undo, t.read, t.live], ['money', 'activity.delegate.withdraw', 'activity-delegate', null]);
    assert.match(t.note, /常驻指令/);
});

test('the registry holds the edit to one record with at least one price in 分 and the single withdrawal to one record id (camelCase)', () => {
    const item = { recordId: 'rec-0000001', targetId: SKU, targetType: 1, presetPromotionPrice: 25000, presetDetailPrice: 24000 };
    assert.equal(assertWriteRequest(post('/delegate/price/edit', { delegatePlanId: PLAN, items: [item] }), 'activity.delegate.price_edit').id, 'activity.delegate.price_edit');
    assert.equal(assertWriteRequest(post('/delegate/price/edit', { delegatePlanId: PLAN, items: [{ recordId: 'rec-0000001', targetId: SKU, targetType: 1, presetDetailPrice: 100 }] }), 'activity.delegate.price_edit').id, 'activity.delegate.price_edit');
    for (const [bad, re, why] of [
        [{ delegatePlanId: PLAN, items: [] }, /exactly one record/, 'none'], [{ delegatePlanId: PLAN, items: [item, item] }, /exactly one record/, 'two'], [{ delegatePlanId: '700123', items: [item] }, /delegatePlanId/, 'a text plan'],
        [{ delegatePlanId: PLAN, items: [{ recordId: 'rec-0000001', targetId: SKU, targetType: 1 }] }, /at least one of presetPromotionPrice and presetDetailPrice/, 'no price at all'],
        [{ delegatePlanId: PLAN, items: [{ ...item, presetPromotionPrice: 250.5 }] }, /whole number of 分/, 'fractional'], [{ delegatePlanId: PLAN, items: [{ ...item, presetPromotionPrice: 0 }] }, /above 0/, 'zero'],
        [{ delegatePlanId: PLAN, items: [{ ...item, presetDetailPrice: 25001 }] }, /must not exceed presetPromotionPrice/, 'detail above promotion'], [{ delegatePlanId: PLAN, items: [{ ...item, targetType: 0 }] }, /targetType/, 'target type 0'],
        [{ delegatePlanId: PLAN, items: [{ ...item, recordId: 'x' }] }, /ids/, 'bad record id'], [{ delegatePlanId: PLAN, items: [{ ...item, planId: PLAN }] }, /planId/, 'another key'],
        [{ delegatePlanId: PLAN, items: [{ ...item, ignoreWarning: true }] }, /continue anyway|never sends|ignoreWarning/, 'a flag'], [{ delegatePlanId: PLAN, items: [item], force: true }, /continue anyway|never sends/, 'force'],
    ]) assert.throws(() => assertWriteRequest(post('/delegate/price/edit', bad), 'activity.delegate.price_edit'), (e) => refused(e) && re.test(e.message), why);
    assert.equal(delegatePriceEditProblem({ delegatePlanId: PLAN, items: [item] }), null);

    assert.equal(assertWriteRequest(post('/delegate/withdraw', { delegatePlanId: PLAN, recordIds: ['rec-0000001'] }), 'activity.delegate.withdraw').id, 'activity.delegate.withdraw');
    for (const [bad, why] of [[{ delegatePlanId: PLAN, recordIds: [] }, 'none'], [{ delegatePlanId: PLAN, recordIds: ['rec-0000001', 'rec-0000002'] }, 'two (that is the batch task)'], [{ delegatePlanId: PLAN, recordIds: 'rec-0000001' }, 'text'],
        [{ delegatePlanId: PLAN, recordIds: ['x'] }, 'bad id'], [{ delegatePlanId: 0, recordIds: ['rec-0000001'] }, 'plan 0'], [{ delegatePlanId: PLAN, recordIds: ['rec-0000001'], confirm: true }, 'a flag']]) {
        assert.throws(() => assertWriteRequest(post('/delegate/withdraw', bad), 'activity.delegate.withdraw'), refused, why);
    }
    assert.equal(delegateWithdrawProblem({ delegatePlanId: PLAN, recordIds: ['rec-0000001'] }), null);
    for (const [p, b] of [['/delegate/price/edit', '{}'], ['/delegate/withdraw', '{}'], ['/delegate/protocal/sign', '{}']]) assert.equal(isReadRequest('POST', `${PREFIX}${p}`, b), false, p);
    for (const p of ['/delegate/enroll/record/list', '/delegate/info/detail', '/delegate/protocal/sign/check', '/delegate/plan/pool-item']) assert.equal(isReadRequest('POST', `${PREFIX}${p}`, '{}'), true, p);
    assert.deepEqual(['activity.delegate.price_edit', 'activity.delegate.withdraw', 'activity.delegate.withdraw_batch'].map((id) => writeEntry(id).risk), ['money', 'money', 'money']);
    assert.deepEqual(writeEntry('activity.delegate.price_edit').undo, 'self');
});

// ════════ the command ════════

test('preview: each action says what it commits (a standing instruction), shows the exact request in 分, and nothing is read or sent', async () => {
    const e = await run({ ...ENROLL }, {});
    assert.deepEqual([e.h.seen.length, e.r.executed, e.r.write.id, e.r.write.risk, e.r.write.undo], [0, false, 'activity.delegate.enroll', 'money', 'activity.delegate.withdraw']);
    assert.equal(e.it.request.url, `https://ark.xiaohongshu.com${SUBMIT}`);
    assert.equal(e.it.request.headers['x-subsystem'], 'ark');
    assert.deepEqual(e.it.request.body.input.extra, { plan_id: PLAN, items: [{ new_item_id: ITEM, target_type: 1, target_id: SKU, preset_promotion_price: 30000, preset_detail_price: 27000 }] });
    assert.deepEqual([e.r.presetPrice, e.r.presetDetailPrice], [{ yuan: '300', fen: 30000 }, { yuan: '270', fen: 27000 }]);
    assert.match(e.r.effects.commits, /常驻指令.*不再等你确认/);
    assert.match(e.r.effects.undo, /activity-delegate --action withdraw --plan-id 700123 --sku-id sku-00000000000000000000001 --execute/);
    assert.match(e.r.units.preset_promotion_price, /分/);
    assert.equal(assertWriteRequest({ method: 'POST', url: e.it.request.url, body: JSON.stringify(e.it.request.body) }, 'activity.delegate.enroll').id, 'activity.delegate.enroll');
    const t = await run({ action: 'enroll', 'item-id': ITEM, 'sku-id': SKU, 'threshold-price': true }, {});
    assert.deepEqual(t.it.request.body.input.extra.items, [{ new_item_id: ITEM, target_type: 1, target_id: SKU }]);
    assert.match(t.r.priceMode, /threshold/);
    const ed = await run({ action: 'edit-price', 'sku-id': SKU, 'preset-price': '250.5' }, {});
    assert.deepEqual(ed.it.request.body, { delegatePlanId: PLAN, items: [{ recordId: null, targetId: SKU, targetType: null, presetPromotionPrice: 25050 }] });
    assert.equal(ed.r.write.id, 'activity.delegate.price_edit');
    const w = await run({ action: 'withdraw', 'sku-id': SKU }, {});
    assert.equal(w.r.write.id, 'activity.delegate.withdraw');
    assert.equal(w.it.request.url, `https://ark.xiaohongshu.com${PREFIX}/delegate/withdraw`);
    assert.match(w.r.effects.commits, /退出这个计划之后的所有大促/);
    const one = await run({ action: 'withdraw', 'record-id': ['rec-0000000000000000001'] }, {});
    assert.deepEqual([one.r.write.id, one.it.request.body], ['activity.delegate.withdraw', { delegatePlanId: PLAN, recordIds: ['rec-0000000000000000001'] }]);
    const many = await run({ action: 'withdraw', 'record-id': ['rec-0000000000000000001', 'rec-0000000000000000002'] }, {});
    assert.deepEqual([many.r.write.id, many.it.request.body.task_name, many.it.request.body.input.extra], ['activity.delegate.withdraw_batch', 'batch_cancel_delegate_item', { plan_id: PLAN, record_ids: ['rec-0000000000000000001', 'rec-0000000000000000002'] }]);
    assert.equal(many.h.seen.length, 0);
});

test('--action records only reads: the plan first (an unknown plan is not "no records"), then the record list in pages with pageNum / pageSize; a filter by SKU and state; nothing of the SKU\'s name', async () => {
    const records = [HOSTED, recordRow({ recordId: 'rec-0000000000000000002', targetId: SKU2, skuId: SKU2, delegateState: 2 })];
    const x = await run({ action: 'records' }, { records });
    assert.deepEqual(seq(x.h), ['POST campaign/delegate/info/detail', 'POST campaign/delegate/enroll/record/list']);
    assert.deepEqual(x.h.seen[1].body, { planId: PLAN, pageNum: 1, pageSize: 10 });
    assert.deepEqual([x.r.total, x.r.read, x.r.complete, x.r.records.map((r) => r.stateName)], [2, 2, true, ['托管成功', '撤销托管']]);
    assert.equal(JSON.stringify(x.r).includes('PRIVATE'), false);
    assert.match(x.r.units.presets, /元/);
    const sku = await run({ action: 'records', 'sku-id': SKU, state: 'success' }, { records });
    assert.deepEqual(sku.h.seen[1].body, { planId: PLAN, targetId: SKU, delegateState: 1, pageNum: 1, pageSize: 10 });
    assert.equal(sku.r.records.length, 1);
    const none = await assert.rejects(() => run({ action: 'records' }, { plan: null }), usage);
    void none;
    for (const opts of [{ execute: true }, { check: true }, { 'item-id': ITEM }, { 'preset-price': '1' }, { 'threshold-price': true }, { 'record-id': ['rec-0000001'] }, { state: 'gone' }]) {
        await assert.rejects(() => run({ action: 'records', ...opts }, {}), usage, JSON.stringify(opts));
    }
    const paged = await run({ action: 'records', 'page-size': '1', pages: '2' }, { records });
    assert.deepEqual([paged.r.read, paged.r.complete, paged.r.records.length], [2, true, 2]);
});

test('--check says what an enrolment / an edit / a withdrawal would do and why not; nothing is sent', async () => {
    const e = await run({ ...ENROLL, check: true }, {});
    assert.deepEqual([e.r.verdict, e.r.executed, e.out.exitCode, e.st.writes.length], ['WOULD_SEND', false, 0, 0]);
    assert.deepEqual(e.r.gates.map((g) => [g.gate, g.ok]), [['plan', true], ['sku', true], ['price', true]]);
    assert.deepEqual(seq(e.h), ['POST campaign/delegate/info/detail', 'POST campaign/delegate/protocal/sign/check', 'POST campaign/delegate/plan/pool-item', 'POST campaign/delegate/enroll/record/list']);
    assert.deepEqual(e.h.seen[2].body, { planId: PLAN, page: 1, perPage: 5, sceneType: 1, keyword: ITEM });
    assert.deepEqual(e.h.seen[3].body, { planId: PLAN, targetId: SKU, delegateState: 1, pageNum: 1, pageSize: 10 });
    const unsigned = await run({ ...ENROLL, check: true }, { signed: false });
    assert.deepEqual([unsigned.r.verdict, unsigned.out.exitCode], ['STATE_CONFLICT', 1]);
    assert.match(unsigned.r.conflict, /activity-sign --what delegate-protocol --plan-id 700123/);
    assert.deepEqual(seq(unsigned.h), ['POST campaign/delegate/info/detail', 'POST campaign/delegate/protocal/sign/check']);
    const ed = await run({ action: 'edit-price', 'sku-id': SKU, 'preset-price': '290', check: true }, { records: [HOSTED] });
    assert.deepEqual([ed.r.verdict, ed.r.record.recordId, ed.r.request.body.items[0].presetPromotionPrice, ed.r.request.body.items[0].presetDetailPrice], ['WOULD_SEND', 'rec-0000000000000000001', 29000, 27000]);
    const kept = await run({ action: 'edit-price', 'sku-id': SKU, 'preset-price': '250', check: true }, { records: [HOSTED] });
    assert.deepEqual([kept.r.verdict, kept.r.record, kept.out.exitCode], ['STATE_CONFLICT', null, 1]);
    assert.match(kept.r.conflict, /预设到手价需≤ ¥250（预设到手价沿用现有的 270 元（没给 --preset-detail-price），页面的校验是两个一起看的：一起改它）/);
    assert.match(ed.r.undo, /--action edit-price --plan-id 700123 --sku-id sku-00000000000000000000001 --preset-price 300 --preset-detail-price 270 --execute/);
    const w = await run({ action: 'withdraw', 'sku-id': SKU, check: true }, { records: [HOSTED] });
    assert.deepEqual([w.r.verdict, w.r.write.id, w.r.records], ['WOULD_SEND', 'activity.delegate.withdraw', [{ recordId: 'rec-0000000000000000001', targetId: SKU, state: '托管成功' }]]);
    assert.match(w.r.undo, /--action enroll --plan-id 700123 --item-id item-0000000000000000000001 --sku-id sku-00000000000000000000001 --preset-price 300 --preset-detail-price 270 --execute/);
    await assert.rejects(() => run({ ...ENROLL, check: true, execute: true }, {}), usage);
});

test('execute enrol: plan, agreement, pool, records; ONE task submit as the page sends it; the task polled; the records read → VERIFIED_SUCCESS with the record id; the SKU\'s name never appears', async () => {
    const x = await run({ ...ENROLL, execute: true }, {});
    assert.deepEqual(seq(x.h), [
        'POST campaign/delegate/info/detail', 'POST campaign/delegate/protocal/sign/check', 'POST campaign/delegate/plan/pool-item', 'POST campaign/delegate/enroll/record/list',
        'POST long_task/task/submit', 'GET long_task/task/detail', 'POST campaign/delegate/enroll/record/list',
    ]);
    assert.equal(x.st.writes.length, 1);
    assert.deepEqual(x.st.writes[0].body, delegateEnrollBody({ planId: PLAN, itemId: ITEM, skuId: SKU, promotionFen: 30000, detailFen: 27000 }));
    assert.equal(x.st.writes[0].headers['x-subsystem'], 'ark');
    assert.deepEqual([x.it.outcome, x.out.exitCode, x.it.targetId], ['VERIFIED_SUCCESS', 0, SKU]);
    assert.deepEqual(x.it.readBack.matched.sort(), ['hosted', 'presetDetailFen', 'presetPromotionFen']);
    assert.deepEqual([x.it.readBack.info.taskState, x.it.readBack.info.recordState], ['finished', '托管成功']);
    assert.equal(x.it.undo, `xhs activity-delegate --action withdraw --plan-id ${PLAN} --sku-id ${SKU} --execute`);
    assert.equal(JSON.stringify(x.r).includes('PRIVATE'), false);
    assert.equal(x.st.signWrites, 0, 'the agreement is never signed on the way');
    assert.equal(seq(x.h).some((s) => /protocal\/sign$/.test(s)), false);
});

test('threshold mode: no preset in the request, and the record read back must be hosted; the choice is explicit (no price flag at all is a usage error)', async () => {
    const x = await run({ action: 'enroll', 'item-id': ITEM, 'sku-id': SKU, 'threshold-price': true, execute: true }, {});
    assert.deepEqual(x.st.writes[0].body.input.extra.items, [{ new_item_id: ITEM, target_type: 1, target_id: SKU }]);
    assert.deepEqual([x.it.outcome, x.it.readBack.matched], ['VERIFIED_SUCCESS', ['hosted']]);
    await assert.rejects(() => run({ action: 'enroll', 'item-id': ITEM, 'sku-id': SKU, execute: true }, {}), (e) => usage(e) && /say what price the SKU is enrolled at/.test(e.message));
    await assert.rejects(() => run({ ...ENROLL, 'threshold-price': true, execute: true }, {}), (e) => usage(e) && /not both/.test(e.message));
    const detailOnly = await run({ action: 'enroll', 'item-id': ITEM, 'sku-id': SKU, 'threshold-price': true, 'preset-detail-price': '250', execute: true }, {});
    assert.deepEqual(detailOnly.st.writes[0].body.input.extra.items, [{ new_item_id: ITEM, target_type: 1, target_id: SKU, preset_detail_price: 25000 }]);
    assert.equal(detailOnly.it.outcome, 'VERIFIED_SUCCESS');
});

test('enrol: every gate stops the run before anything is sent', async () => {
    const gate = async (cfg, re, why, opts = {}) => {
        const x = await run({ ...ENROLL, ...opts, execute: true }, cfg);
        assert.deepEqual([x.it.outcome, x.st.writes.length, x.out.exitCode], ['STATE_CONFLICT', 0, 1], why);
        assert.match(x.it.detail, re, why);
        return x;
    };
    const unsigned = await gate({ signed: false }, /需要先签协议：xhs activity-sign --what delegate-protocol --plan-id 700123/, 'agreement');
    assert.equal(unsigned.st.signWrites, 0);
    assert.deepEqual(seq(unsigned.h), ['POST campaign/delegate/info/detail', 'POST campaign/delegate/protocal/sign/check']);
    await gate({ plan: null }, /平台没有长周期计划 700123/, 'no such plan');
    await gate({ plan: { ...SHAPES.plan, canEnroll: false } }, /canEnroll 不是 true/, 'cannot enrol');
    await gate({ plan: { id: PLAN, canEnroll: true } }, /没有答 requireProtocol/, 'no requireProtocol');
    await gate({ skus: [{ skuId: SKU2, skuName: 'n', price: '1', stock: 1, signUp: false }] }, /不在商品.*可报名规格里/, 'SKU not in the pool');
    await gate({ skus: [{ skuId: SKU, skuName: 'n', price: '350', stock: 1, signUp: true }] }, /已托管（signUp 为 true/, 'hosted');
    await gate({ records: [HOSTED] }, /已有托管记录 rec-0000000000000000001/, 'a live record');
    await gate({}, /预设活动价需≤ ¥350/, 'preset above the SKU price', { 'preset-price': '350.01' });
    await gate({}, /预设到手价需≤ ¥300/, 'detail above the preset', { 'preset-price': '300', 'preset-detail-price': '300.5' });
    // an item the keyword search does not list
    const missing = await run({ ...ENROLL, 'item-id': 'item-nothing-000000000001', execute: true }, {});
    assert.deepEqual([missing.it.outcome, missing.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(missing.it.detail, /不在计划 700123 的「可报名商品」里/);
});

test('enrol: a task that ended unsuccessfully with no record → FAILED with the platform\'s words; still running → ACCEPTED_UNVERIFIED and never a second submit; no task id → the records decide', async () => {
    const bad = await run({ ...ENROLL, execute: true }, { ignore: true, taskAnswers: [{ status: 3, result: { success: false, msg: '商品不满足准入门槛', file_url: 'https://files.example/x.xlsx' } }] });
    assert.equal(bad.it.outcome, 'FAILED');
    assert.match(bad.it.detail, /task finished unsuccessfully: 商品不满足准入门槛/);
    assert.equal(JSON.stringify(bad.r).includes('files.example'), false);
    assert.equal('undo' in bad.it, false);
    const running = await run({ ...ENROLL, execute: true }, { ignore: true, taskAnswers: [{ status: 1 }] });
    assert.equal(running.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(running.it.detail, /still running after .* reads.*do not submit again/);
    assert.equal(running.st.writes.length, 1);
    assert.match(running.it.recheck, /xhs activity-delegate --action records --plan-id 700123 --sku-id/);
    const noId = await run({ ...ENROLL, execute: true }, { submit: ok({}) });
    assert.equal(noId.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(noId.it.detail, /task cannot be followed.*no task id/);
    assert.deepEqual(noId.it.readBack.matched.sort(), ['hosted', 'presetDetailFen', 'presetPromotionFen']);
    const off = await run({ ...ENROLL, execute: true }, { ignore: true });
    assert.equal(off.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(off.it.readBack.mismatched.map((m) => m.field), ['hosted']);
    const wrongUnit = await run({ ...ENROLL, execute: true }, { submit: ok({ task_id: 'T1' }) });
    assert.equal(wrongUnit.it.outcome, 'VERIFIED_SUCCESS');
});

test('execute edit-price: the record is found by SKU, the request carries BOTH presets (the one not given keeps its value), the records are read again → VERIFIED_SUCCESS; same values → NO_CHANGE_NEEDED', async () => {
    const x = await run({ action: 'edit-price', 'sku-id': SKU, 'preset-price': '290', execute: true }, { records: [HOSTED] });
    assert.deepEqual(seq(x.h), ['POST campaign/delegate/info/detail', 'POST campaign/delegate/enroll/record/list', 'POST campaign/delegate/price/edit', 'POST campaign/delegate/enroll/record/list']);
    assert.deepEqual(x.st.writes[0].body, { delegatePlanId: PLAN, items: [{ recordId: 'rec-0000000000000000001', targetId: SKU, targetType: 1, presetPromotionPrice: 29000, presetDetailPrice: 27000 }] });
    assert.deepEqual([x.it.outcome, x.out.exitCode], ['VERIFIED_SUCCESS', 0]);
    assert.deepEqual(x.it.state.presets, { before: { promotionFen: 30000, detailFen: 27000 }, after: { promotionFen: 29000, detailFen: 27000 } });
    const both = await run({ action: 'edit-price', 'sku-id': SKU, 'preset-price': '250', 'preset-detail-price': '240', execute: true }, { records: [HOSTED] });
    assert.deepEqual(both.st.writes[0].body.items[0], { recordId: 'rec-0000000000000000001', targetId: SKU, targetType: 1, presetPromotionPrice: 25000, presetDetailPrice: 24000 });
    assert.equal(both.it.outcome, 'VERIFIED_SUCCESS');
    assert.equal(x.it.undo, `xhs activity-delegate --action edit-price --plan-id ${PLAN} --sku-id ${SKU} --preset-price 300 --preset-detail-price 270 --execute`);
    const same = await run({ action: 'edit-price', 'sku-id': SKU, 'preset-price': '300', execute: true }, { records: [HOSTED] });
    assert.deepEqual([same.it.outcome, same.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
    const detail = await run({ action: 'edit-price', 'sku-id': SKU, 'preset-detail-price': '200', execute: true }, { records: [HOSTED] });
    assert.deepEqual(detail.st.writes[0].body.items[0], { recordId: 'rec-0000000000000000001', targetId: SKU, targetType: 1, presetPromotionPrice: 30000, presetDetailPrice: 20000 });
    const bare = await run({ action: 'edit-price', 'sku-id': SKU, 'preset-price': '250', execute: true }, { records: [recordRow({ presetDetailPrice: null })] });
    assert.deepEqual(bare.st.writes[0].body.items[0], { recordId: 'rec-0000000000000000001', targetId: SKU, targetType: 1, presetPromotionPrice: 25000 });
});

test('edit-price: no live record, an over-high price, a failure count → each refused or reported in the platform\'s words; an ok that changed nothing → ACCEPTED_UNVERIFIED', async () => {
    const none = await run({ action: 'edit-price', 'sku-id': SKU, 'preset-price': '290', execute: true }, { records: [] });
    assert.deepEqual([none.it.outcome, none.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(none.it.detail, /一条记录都没有/);
    const high = await run({ action: 'edit-price', 'sku-id': SKU, 'preset-price': '400', execute: true }, { records: [HOSTED] });
    assert.match(high.it.detail, /预设活动价需≤ ¥350/);
    assert.equal(high.st.writes.length, 0);
    const cancelled = await run({ action: 'edit-price', 'sku-id': SKU, 'preset-price': '290', execute: true }, { records: [recordRow({ delegateState: 2 })] });
    assert.match(cancelled.it.detail, /没有「托管成功」的记录（只有 撤销托管）/);
    const failed = await run({ action: 'edit-price', 'sku-id': SKU, 'preset-price': '290', execute: true }, { records: [HOSTED], ignore: true, editAnswer: ok({ successCount: 0, failureCount: 1, failureReasons: { x: '预设价高于准入门槛' } }) });
    assert.equal(failed.it.outcome, 'FAILED');
    assert.match(failed.it.detail, /refused the object: 预设价高于准入门槛/);
    const ignored = await run({ action: 'edit-price', 'sku-id': SKU, 'preset-price': '290', execute: true }, { records: [HOSTED], ignore: true });
    assert.equal(ignored.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(ignored.it.readBack.mismatched.map((m) => [m.field, m.requested, m.observed]), [['presetPromotionFen', 29000, 30000]]);
    const lag = await run({ action: 'edit-price', 'sku-id': SKU, 'preset-price': '290', execute: true }, { records: [HOSTED], lag: 2 });
    assert.deepEqual([lag.it.outcome, lag.it.readBack.reads, lag.h.sleeps], ['VERIFIED_SUCCESS', 3, [2000, 2000]]);
});

test('execute withdraw by SKU: ONE withdraw POST {delegatePlanId, recordIds}, the records read again → VERIFIED_SUCCESS; the undo is a re-enrolment with the old presets', async () => {
    const x = await run({ action: 'withdraw', 'sku-id': SKU, execute: true }, { records: [HOSTED] });
    assert.deepEqual(seq(x.h), ['POST campaign/delegate/info/detail', 'POST campaign/delegate/enroll/record/list', 'POST campaign/delegate/withdraw', 'POST campaign/delegate/enroll/record/list']);
    assert.deepEqual(x.h.seen[1].body, { planId: PLAN, targetId: SKU, delegateState: 1, pageNum: 1, pageSize: 10 });
    assert.deepEqual(x.st.writes[0].body, { delegatePlanId: PLAN, recordIds: ['rec-0000000000000000001'] });
    assert.deepEqual([x.it.outcome, x.out.exitCode, x.it.readBack.matched], ['VERIFIED_SUCCESS', 0, ['record.rec-0000000000000000001']]);
    assert.deepEqual(x.it.state.hosting.after, [{ recordId: 'rec-0000000000000000001', state: 2, stateName: '撤销托管' }]);
    assert.equal(x.it.undo, `xhs activity-delegate --action enroll --plan-id ${PLAN} --item-id ${ITEM} --sku-id ${SKU} --preset-price 300 --preset-detail-price 270 --execute`);
    assert.match(x.r.form, /single POST/);
});

test('execute withdraw by record ids: one id → the single POST; two or more → the batch long task with record_ids, polled, every record read back as 撤销托管', async () => {
    const recs = [HOSTED, recordRow({ recordId: 'rec-0000000000000000002', targetId: SKU2, skuId: SKU2 }), recordRow({ recordId: 'rec-0000000000000000003', targetId: 'sku-0000000000003', skuId: 'sku-0000000000003' })];
    const one = await run({ action: 'withdraw', 'record-id': ['rec-0000000000000000002'], execute: true }, { records: recs });
    assert.deepEqual([one.st.writes[0].kind, one.st.writes[0].body, one.it.outcome], ['withdraw', { delegatePlanId: PLAN, recordIds: ['rec-0000000000000000002'] }, 'VERIFIED_SUCCESS']);
    const many = await run({ action: 'withdraw', 'record-id': ['rec-0000000000000000001', 'rec-0000000000000000003'], execute: true }, { records: recs });
    assert.equal(many.st.writes.length, 1);
    assert.deepEqual([many.st.writes[0].kind, many.st.writes[0].body.task_name, many.st.writes[0].body.input.extra], ['task', 'batch_cancel_delegate_item', { plan_id: PLAN, record_ids: ['rec-0000000000000000001', 'rec-0000000000000000003'] }]);
    assert.equal(many.st.writes[0].headers['x-subsystem'], 'ark');
    assert.deepEqual([many.it.outcome, many.r.write.id, many.st.polls], ['VERIFIED_SUCCESS', 'activity.delegate.withdraw_batch', 1]);
    assert.deepEqual(many.it.readBack.matched.sort(), ['record.rec-0000000000000000001', 'record.rec-0000000000000000003']);
    assert.deepEqual(many.it.state.hosting.after.map((x) => x.stateName), ['撤销托管', '撤销托管']);
    assert.equal(many.it.undo.split('\n').length, 2, 'one re-enrolment hint per record');
    // a record that is not live, or not found, stops the run before anything is sent
    const gone = await run({ action: 'withdraw', 'record-id': ['rec-0000000000000000001', 'rec-nothing-0000001'], execute: true }, { records: recs });
    assert.deepEqual([gone.it.outcome, gone.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(gone.it.detail, /读不到 rec-nothing-0000001/);
    const done = await run({ action: 'withdraw', 'record-id': ['rec-0000000000000000001'], execute: true }, { records: [recordRow({ delegateState: 2 })] });
    assert.deepEqual([done.it.outcome, done.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(done.it.detail, /不是「托管成功」/);
    const part = await run({ action: 'withdraw', 'record-id': ['rec-0000000000000000001', 'rec-0000000000000000002'], execute: true }, { records: recs, ignore: true });
    assert.equal(part.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(part.st.writes.length, 1);
});

test('withdraw: the platform\'s counts say no → FAILED naming them, read back all the same; nothing to withdraw by SKU → STATE_CONFLICT', async () => {
    const no = await run({ action: 'withdraw', 'sku-id': SKU, execute: true }, { records: [HOSTED], ignore: true, withdrawAnswer: ok({ successCount: 0, failureCount: 1 }) });
    assert.equal(no.it.outcome, 'FAILED');
    assert.match(no.it.detail, /refused the object: 撤销托管：成功 0、失败 1/);
    assert.equal(no.st.writes.length, 1);
    const odd = await run({ action: 'withdraw', 'sku-id': SKU, execute: true }, { records: [HOSTED], withdrawAnswer: ok({ successCount: 0, failureCount: 1 }) });
    assert.equal(odd.it.outcome, 'OBSERVED_DESIRED_STATE', 'the record is cancelled although the counts said no');
    const none = await run({ action: 'withdraw', 'sku-id': SKU, execute: true }, { records: [] });
    assert.deepEqual([none.it.outcome, none.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(none.it.detail, /没有可撤销的托管/);
    const two = await run({ action: 'withdraw', 'sku-id': SKU, execute: true }, { records: [HOSTED, recordRow({ recordId: 'rec-0000000000000000009' })] });
    assert.match(two.it.detail, /2 条托管成功的记录：用 --record-id 指定/);
});

test('a platform dialog on a "no" is shown on the row (title, text, buttons), the outcome stays FAILED, nothing is sent again, no continue request is made', async () => {
    const dialog = { code: 402, success: false, msg: '请确认后继续', data: { reject_dialog: { title: '二次确认', content: '<p>预设价低于近 30 天最低价</p>', buttons: [{ text: '继续' }, { text: '取消' }] } } };
    for (const [opts, cfg] of [
        [{ ...ENROLL }, { submit: dialog, ignore: true }],
        [{ action: 'edit-price', 'sku-id': SKU, 'preset-price': '290' }, { records: [HOSTED], editAnswer: dialog, ignore: true }],
        [{ action: 'withdraw', 'sku-id': SKU }, { records: [HOSTED], withdrawAnswer: dialog, ignore: true }],
    ]) {
        const x = await run({ ...opts, execute: true }, cfg);
        assert.equal(x.it.outcome, 'FAILED', JSON.stringify(opts));
        assert.match(x.it.detail, /the platform said no: 请确认后继续 \[the platform asked for a confirmation \(data\.reject_dialog\): 二次确认 — 预设价低于近 30 天最低价; buttons: 继续 \/ 取消/);
        assert.deepEqual(x.it.platformDialog, { where: 'data.reject_dialog', title: '二次确认', content: '预设价低于近 30 天最低价', buttons: ['继续', '取消'] });
        assert.equal(x.st.writes.length, 1, 'sent once; the dialog is not answered');
        assert.equal(x.st.polls, 0);
    }
});

test('usage is checked before anything is read or sent; the write never goes over direct HTTP; each action takes only its own options', async () => {
    const bad = [{}, { action: 'enroll' }, { action: 'nope' }, { ...ENROLL, 'plan-id': undefined }, { ...ENROLL, 'plan-id': '0' }, { ...ENROLL, 'sku-id': undefined }, { ...ENROLL, 'item-id': undefined }, { ...ENROLL, 'sku-id': 'a b' },
        { ...ENROLL, 'preset-price': '0' }, { ...ENROLL, 'preset-price': '1.234' }, { ...ENROLL, 'preset-detail-price': 'x' }, { ...ENROLL, 'record-id': ['rec-0000001'] }, { ...ENROLL, state: 'success' },
        { action: 'edit-price' }, { action: 'edit-price', 'sku-id': SKU }, { action: 'edit-price', 'sku-id': SKU, 'preset-price': '1', 'item-id': ITEM }, { action: 'edit-price', 'sku-id': SKU, 'preset-price': '1', 'threshold-price': true },
        { action: 'withdraw' }, { action: 'withdraw', 'sku-id': SKU, 'record-id': ['rec-0000001'] }, { action: 'withdraw', 'sku-id': SKU, 'preset-price': '1' }, { action: 'withdraw', 'record-id': ['rec-0000001', 'rec-0000001'] },
        { action: 'withdraw', 'record-id': Array.from({ length: 21 }, (_, i) => `rec-${String(i).padStart(10, '0')}`) }, { action: 'withdraw', 'record-id': ['x'] }];
    for (const opts of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        const merged = Object.fromEntries(Object.entries({ 'plan-id': String(PLAN), ...opts, execute: true }).filter(([, v]) => v !== undefined));
        await assert.rejects(() => cmd.run(merged, h.ctx), usage, JSON.stringify(opts).slice(0, 100));
        assert.equal(h.seen.length, 0);
    }
    for (const opts of [ENROLL, { action: 'edit-price', 'sku-id': SKU, 'preset-price': '250' }, { action: 'withdraw', 'sku-id': SKU }]) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ 'plan-id': String(PLAN), ...opts, execute: true, transport: 'http' }, h.ctx), usage);
        await assert.rejects(() => cmd.run({ 'plan-id': String(PLAN), ...opts, execute: true }, { ...h.ctx, env: { XHS_TRANSPORT: 'http' } }), usage);
        assert.deepEqual([h.seen.length, h.notes], [0, []]);
    }
});

test('every request of the command is made as activityark, the application of the page', async () => {
    const p = platform({ records: [HOSTED] });
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (r, opts) => { apps.push(opts?.app); return request(r, opts); };
        return t;
    };
    await cmd.run({ 'plan-id': String(PLAN), action: 'withdraw', 'sku-id': SKU, execute: true }, h.ctx);
    assert.equal(apps.length, 4);
    assert.deepEqual([...new Set(apps)], ['activityark']);
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['activity-delegate'], ['activity-delegate', '--action', 'enroll', '--plan-id', String(PLAN)], ['activity-delegate', '--action', 'withdraw', '--plan-id', 'x', '--sku-id', SKU]]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['activity-delegate', '--action', 'enroll', '--plan-id', String(PLAN), '--item-id', ITEM, '--sku-id', SKU, '--preset-price', '300'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.equal(JSON.parse(pre.stdout).items[0].request.body.input.extra.items[0].preset_promotion_price, 30000);
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  activity-delegate /);
        assert.match((await cli(['activity-delegate', '--help'], {})).stdout, /standing/);
    } finally { await chrome.close(); }
});

// ════════ added after the first mutation run (tools/mutate.mjs, 2026-10-13): the cases the tests above did not tell apart ════════

const recId = (n) => `rec-${String(n).padStart(19, '0')}`;
const many = (n, over = () => ({})) => Array.from({ length: n }, (_, i) => recordRow({ recordId: recId(i + 1), ...over(i) }));
const isList = (s) => s.pathname.endsWith('/delegate/enroll/record/list');
const listPages = (h) => h.seen.filter(isList).map((s) => s.body.pageNum);

test('parsers: a SKU price is a numeric text or a finite number; a record number is a finite number; the target is targetId, then skuId; a record that is not an object is a changed answer', () => {
    const price = (p) => parsePlanPoolItem({ total: 1, items: [{ itemId: ITEM, skuList: [{ skuId: SKU, signUp: false, price: p }] }] }, ITEM).skus[0].price;
    assert.deepEqual([price('250'), price('12.5'), price(250), price(0)], [250, 12.5, 250, 0]);
    for (const bad of ['abc', '1e3', '', '-5', ' 5', NaN, Infinity, null, undefined, {}]) assert.equal(price(bad), null, String(bad));
    const one = (over) => parseDelegateRecords({ total: 1, records: [recordRow(over)] }).rows[0];
    const numbers = one({ presetPromotionPrice: NaN, presetDetailPrice: Infinity, submitPrice: '5', estimatedDetailPrice: null, price: undefined });
    assert.deepEqual([numbers.presetPromotionPrice, numbers.presetDetailPrice, numbers.submitPrice, numbers.estimatedDetailPrice, numbers.price], [null, null, null, null, null]);
    assert.equal(one({ targetId: SKU, skuId: SKU2 }).targetId, SKU, 'targetId first');
    assert.equal(one({ targetId: '', skuId: SKU }).targetId, SKU, 'an empty targetId falls back to skuId');
    assert.equal(one({ targetId: undefined, skuId: SKU }).targetId, SKU);
    assert.equal(one({ targetId: SKU, skuId: undefined }).skuId, null);
    assert.throws(() => parseDelegateRecords({ total: 1, records: [recordRow({ targetId: '', skuId: '' })] }), mismatch);
    for (const bad of [null, ['x'], 'x']) assert.throws(() => parseDelegateRecords({ total: 1, records: [bad] }), mismatch, JSON.stringify(bad));
    assert.equal(one({ enrollStateItem: undefined }).signupState, null);
    assert.equal(one({ enrollStateItem: { enrollState: 'x' } }).signupState, null);
    assert.equal(one({ enrollStateItem: { enrollState: 200 } }).signupState, 200);
});

test('presetPriceProblem edges: an empty text is blank; 1 元 and 0.5 元 are prices; a SKU price of 1 is a bound; a blank preset price leaves the detail price unbounded', () => {
    const p = (promotion, detail, skuPrice = 350) => presetPriceProblem({ promotion, detail, skuPrice });
    assert.equal(p('', ''), null);
    assert.equal(p('1', null), null);
    assert.equal(p('0.5', null), null);
    assert.match(p('1.5', null, 1), /预设活动价需≤ ¥1$/);
    assert.equal(p('', '300'), null, 'a blank (empty) preset price: no bound for the detail price');
    assert.equal(p(undefined, '300'), null);
    assert.match(p('0.01', '0.02'), /预设到手价需≤ ¥0.01/);
});

test('the judges say ok: true next to what they chose; withdraw judges the plan too; a record without a skuId is still the SKU\'s by its targetId', () => {
    const rows = parseDelegateRecords({ total: 2, records: [recordRow({ skuId: undefined }), recordRow({ recordId: 'rec-2', targetId: SKU2, skuId: SKU2 })] }).rows;
    assert.deepEqual(recordsOfTarget(rows, SKU).map((r) => r.recordId), [recId(1)]);
    const edit = judgeDelegateEdit({ plan: {}, rows, want: { planId: PLAN, skuId: SKU } });
    assert.deepEqual([edit.ok, edit.record.recordId], [true, recId(1)]);
    assert.match(judgeDelegateWithdraw({ plan: null, rows, want: { planId: PLAN, skuId: SKU, recordIds: [] } }).conflict, /平台没有长周期计划 700123/);
    const bySku = judgeDelegateWithdraw({ plan: {}, rows, want: { planId: PLAN, skuId: SKU, recordIds: [] } });
    assert.deepEqual([bySku.ok, bySku.records.length], [true, 1]);
    const byId = judgeDelegateWithdraw({ plan: {}, rows, want: { planId: PLAN, skuId: null, recordIds: [recId(1)] } });
    assert.deepEqual([byId.ok, byId.records.length], [true, 1]);
});

test('usage edges: an unknown --action never falls through to another; each option foreign to withdraw or edit-price is refused on its own; 20 record ids are the most; an empty --site is refused', async () => {
    const refuse = async (opts, re) => {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ 'plan-id': String(PLAN), ...opts, execute: true }, h.ctx), (e) => usage(e) && re.test(e.message), JSON.stringify(opts).slice(0, 80));
        assert.equal(h.seen.length, 0);
    };
    await refuse({ action: 'nope', 'sku-id': SKU }, /--action must be one of enroll, edit-price, withdraw, records/);
    await refuse({ action: 'withdraw', 'sku-id': SKU, 'item-id': ITEM }, /takes --plan-id with --sku-id or --record-id only/);
    await refuse({ action: 'withdraw', 'sku-id': SKU, 'preset-detail-price': '1' }, /takes --plan-id with --sku-id or --record-id only/);
    await refuse({ action: 'withdraw', 'sku-id': SKU, 'threshold-price': true }, /takes --plan-id with --sku-id or --record-id only/);
    await refuse({ action: 'withdraw', 'sku-id': SKU, state: 'success' }, /takes --plan-id with --sku-id or --record-id only/);
    await refuse({ action: 'edit-price', 'preset-price': '1' }, /needs --sku-id/);
    await refuse({ action: 'withdraw', 'sku-id': SKU, site: '' }, /unknown site/);
    await refuse({ action: 'withdraw', 'record-id': Array.from({ length: 21 }, (_, i) => recId(i + 1)) }, /at most 20 records/);
    const twenty = await run({ action: 'withdraw', 'record-id': Array.from({ length: 20 }, (_, i) => recId(i + 1)) }, {});
    assert.deepEqual([twenty.r.write.id, twenty.it.request.body.input.extra.record_ids.length], ['activity.delegate.withdraw_batch', 20]);
});

test('--state: success / cancelled / rejected are the platform\'s delegateState 1 / 2 / 3; the page size is at most 20', async () => {
    const records = [recordRow({ recordId: recId(1) }), recordRow({ recordId: recId(2), delegateState: 2 }), recordRow({ recordId: recId(3), delegateState: 3 })];
    for (const [name, code, label] of [['success', 1, '托管成功'], ['cancelled', 2, '撤销托管'], ['rejected', 3, '托管驳回']]) {
        const x = await run({ action: 'records', state: name }, { records });
        assert.equal(x.h.seen[1].body.delegateState, code, name);
        assert.deepEqual([x.r.state, x.r.stateName, x.r.records.map((r) => r.stateName)], [code, label, [label]], name);
    }
    await assert.rejects(() => run({ action: 'records', 'page-size': '21' }, {}), usage);
    assert.equal((await run({ action: 'records', 'page-size': '20' }, { records })).h.seen[1].body.pageSize, 20);
});

test('the record list is read page by page: every page of a SKU with many records, one read per page, none past the end; a short page or the page cap leaves it incomplete', async () => {
    const list = (x) => listPages(x.h);
    const cancelled = (n) => many(n, () => ({ delegateState: 2 }));
    const live = recordRow({ recordId: recId(99) });
    // 25 records of the SKU, the live one listed last: three pages
    const three = await run({ action: 'edit-price', 'sku-id': SKU, 'preset-price': '290', check: true }, { records: [...cancelled(24), live] });
    assert.deepEqual([three.r.verdict, three.r.record.recordId, list(three)], ['WOULD_SEND', recId(99), [1, 2, 3]]);
    // exactly two full pages: the second page ends the read, there is no third read
    const two = await run({ action: 'edit-price', 'sku-id': SKU, 'preset-price': '290', check: true }, { records: [...cancelled(19), live] });
    assert.deepEqual([two.r.verdict, list(two)], ['WOULD_SEND', [1, 2]]);
    // a page shorter than asked ends the read even when the total says more
    const cut = await run({ action: 'edit-price', 'sku-id': SKU, 'preset-price': '290', check: true }, { records: [HOSTED], listTotal: 50 });
    assert.deepEqual([cut.r.verdict, cut.out.exitCode, list(cut)], ['STATE_CONFLICT', 1, [1]]);
    assert.match(cut.r.conflict, /读不全（1 \/ 50）/);
    assert.equal(cut.r.gates.at(-1).ok, false);
    // the page cap: 20 pages of 10, never a 21st
    const deep = await run({ action: 'edit-price', 'sku-id': SKU, 'preset-price': '290', check: true }, { records: cancelled(205) });
    assert.match(deep.r.conflict, /读不全（200 \/ 205）/);
    assert.deepEqual(list(deep), Array.from({ length: 20 }, (_, i) => i + 1));
    // the enrolment's gate and the withdrawal by SKU refuse a list they could not read to its end
    const enrol = await run({ ...ENROLL, check: true }, { listTotal: 50 });
    assert.deepEqual([enrol.r.verdict, enrol.r.gates.at(-1).gate, enrol.r.gates.at(-1).ok], ['STATE_CONFLICT', 'records', false]);
    assert.match(enrol.r.conflict, /读不全（0 \/ 50）：不能确定这个规格有没有托管过/);
    const withdraw = await run({ action: 'withdraw', 'sku-id': SKU, check: true }, { records: [HOSTED], listTotal: 50 });
    assert.match(withdraw.r.conflict, /读不全（1 \/ 50）：不能确定这个规格有几条托管成功的记录/);
});

test('withdraw by record id: a record on a later page is found, and the read stops once every asked record is found; the read-back finds it on that page too', async () => {
    const recs = many(25);
    const far = await run({ action: 'withdraw', 'record-id': [recId(24)], check: true }, { records: recs });
    assert.deepEqual([far.r.verdict, listPages(far.h)], ['WOULD_SEND', [1, 2, 3]]);
    const near = await run({ action: 'withdraw', 'record-id': [recId(2)], check: true }, { records: recs });
    assert.deepEqual([near.r.verdict, listPages(near.h)], ['WOULD_SEND', [1]]);
    const two = await run({ action: 'withdraw', 'record-id': [recId(2), recId(13)], check: true }, { records: recs });
    assert.deepEqual([two.r.verdict, listPages(two.h)], ['WOULD_SEND', [1, 2]]);
    const done = await run({ action: 'withdraw', 'record-id': [recId(24)], execute: true }, { records: recs });
    assert.deepEqual([done.it.outcome, done.it.readBack.matched, done.st.writes.length], ['VERIFIED_SUCCESS', [`record.${recId(24)}`], 1]);
    assert.deepEqual(listPages(done.h), [1, 2, 3, 1, 2, 3], 'the same record is looked up before and after');
    // by SKU every live record is counted: twelve of them are twelve, not the ten of the first page
    const twelve = await run({ action: 'withdraw', 'sku-id': SKU, check: true }, { records: many(12) });
    assert.match(twelve.r.conflict, /有 12 条托管成功的记录/);
});

test('the read-back of an enrolment finds the live record wherever the list puts it; with none it names the first record, the platform\'s own', async () => {
    const x = await run({ ...ENROLL, execute: true }, { records: many(24, () => ({ delegateState: 2 })) });
    assert.deepEqual([x.it.outcome, x.it.readBack.info.recordId, x.it.readBack.info.recordState], ['VERIFIED_SUCCESS', recId(25), '托管成功']);
    assert.deepEqual(listPages(x.h).slice(-3), [1, 2, 3]);
    const nothing = await run({ ...ENROLL, execute: true }, { records: many(2, () => ({ delegateState: 2 })), ignore: true });
    assert.deepEqual([nothing.it.outcome, nothing.it.readBack.info.recordId, nothing.it.readBack.info.recordState], ['ACCEPTED_UNVERIFIED', recId(1), '撤销托管']);
});

test('edit-price keeps what is not given: a preset of 0 is no preset, a preset of exactly 1 元 is one; the message names which preset no longer fits', async () => {
    const check = (opts, rec) => run({ action: 'edit-price', 'sku-id': SKU, check: true, ...opts }, { records: [rec] });
    const body = (x) => x.r.request.body.items[0];
    const zero = await check({ 'preset-detail-price': '100' }, recordRow({ presetPromotionPrice: 0, presetDetailPrice: 0 }));
    assert.deepEqual(body(zero), { recordId: recId(1), targetId: SKU, targetType: 1, presetDetailPrice: 10000 });
    const zeroDetail = await check({ 'preset-price': '290' }, recordRow({ presetPromotionPrice: 300, presetDetailPrice: 0 }));
    assert.deepEqual(body(zeroDetail), { recordId: recId(1), targetId: SKU, targetType: 1, presetPromotionPrice: 29000 });
    const oneYuan = await check({ 'preset-detail-price': '0.5' }, recordRow({ presetPromotionPrice: 1, presetDetailPrice: 0.8 }));
    assert.deepEqual(body(oneYuan), { recordId: recId(1), targetId: SKU, targetType: 1, presetPromotionPrice: 100, presetDetailPrice: 50 });
    const oneDetail = await check({ 'preset-price': '290' }, recordRow({ presetPromotionPrice: 300, presetDetailPrice: 1 }));
    assert.deepEqual(body(oneDetail), { recordId: recId(1), targetId: SKU, targetType: 1, presetPromotionPrice: 29000, presetDetailPrice: 100 });
    // which preset no longer fits
    assert.equal((await check({ 'preset-detail-price': '350' }, HOSTED)).r.conflict, '预设到手价需≤ ¥300');
    assert.equal((await check({ 'preset-detail-price': '100' }, recordRow({ price: 200 }))).r.conflict, '预设活动价需≤ ¥200（预设活动价沿用现有的）');
    assert.equal((await check({ 'preset-price': '250', 'preset-detail-price': '260' }, HOSTED)).r.conflict, '预设到手价需≤ ¥250');
    assert.equal((await check({ 'preset-price': '250' }, HOSTED)).r.conflict, '预设到手价需≤ ¥250（预设到手价沿用现有的 270 元（没给 --preset-detail-price），页面的校验是两个一起看的：一起改它）');
    // the report shows a preset of 0 as 0, not as unknown
    const x = await run({ action: 'edit-price', 'sku-id': SKU, 'preset-detail-price': '100', execute: true }, { records: [recordRow({ presetPromotionPrice: 0, presetDetailPrice: 0 })] });
    assert.equal(x.it.outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(x.it.state.presets, { before: { promotionFen: 0, detailFen: 0 }, after: { promotionFen: 0, detailFen: 10000 } });
});

test('--check of each action: executed is false, the exit code follows the verdict, the gates are named, nothing to change shows no request, a plan that does not exist is named', async () => {
    const good = await run({ action: 'edit-price', 'sku-id': SKU, 'preset-price': '290', check: true }, { records: [HOSTED] });
    assert.deepEqual([good.r.executed, good.r.verdict, good.out.exitCode, good.r.gates.map((g) => [g.gate, g.ok])], [false, 'WOULD_SEND', 0, [['record', true], ['price', true]]]);
    const same = await run({ action: 'edit-price', 'sku-id': SKU, 'preset-price': '300', check: true }, { records: [HOSTED] });
    assert.deepEqual([same.r.verdict, same.r.request, same.out.exitCode], ['NO_CHANGE_NEEDED', null, 0]);
    const none = await run({ action: 'edit-price', 'sku-id': SKU, 'preset-price': '290', check: true }, { records: [] });
    assert.deepEqual([none.r.verdict, none.r.gates.at(-1).ok, none.out.exitCode, none.r.request], ['STATE_CONFLICT', false, 1, null]);
    assert.match((await run({ action: 'edit-price', 'sku-id': SKU, 'preset-price': '290', check: true }, { plan: null })).r.conflict, /平台没有长周期计划 700123/);

    const w = await run({ action: 'withdraw', 'sku-id': SKU, check: true }, { records: [HOSTED] });
    assert.deepEqual([w.r.executed, w.r.verdict, w.out.exitCode, w.r.gates.map((g) => [g.gate, g.ok])], [false, 'WOULD_SEND', 0, [['records', true]]]);
    const wNone = await run({ action: 'withdraw', 'sku-id': SKU, check: true }, { records: [] });
    assert.deepEqual([wNone.r.verdict, wNone.out.exitCode, wNone.r.gates.at(-1).ok, wNone.r.request], ['STATE_CONFLICT', 1, false, null]);
    assert.match((await run({ action: 'withdraw', 'sku-id': SKU, check: true }, { plan: null })).r.conflict, /平台没有长周期计划 700123/);

    const e = await run({ ...ENROLL, check: true }, {});
    assert.equal(e.r.request.body.input.extra.items[0].preset_promotion_price, 30000);
    const blocked = await run({ ...ENROLL, check: true }, { records: [HOSTED] });
    assert.deepEqual([blocked.r.verdict, blocked.r.request, blocked.r.gates.at(-1).ok], ['STATE_CONFLICT', null, false]);
});

test('the polling budget of the enrolment and of the batch withdrawal: 30 reads at first, 3 on a later read-back, a finished task is asked once; the read-back is repeated 3 times at 2 seconds', async () => {
    const stuck = await run({ ...ENROLL, execute: true }, { taskAnswers: [{ status: 2 }] });
    assert.match(stuck.it.detail, /still running after 30 reads/);
    assert.deepEqual([stuck.st.polls, stuck.it.outcome, stuck.st.writes.length], [30, 'ACCEPTED_UNVERIFIED', 1]);
    const never = await run({ ...ENROLL, execute: true }, { taskAnswers: [{ status: 2 }], ignore: true });
    assert.deepEqual([never.st.polls, never.it.readBack.reads], [30 + 3 * 3, 4]);
    assert.deepEqual([never.h.sleeps.filter((s) => s === 1000).length, never.h.sleeps.filter((s) => s === 2000).length], [29 + 3 * 2, 3]);
    const lagged = await run({ ...ENROLL, execute: true }, { lag: 2 });
    assert.deepEqual([lagged.st.polls, lagged.it.readBack.reads], [1, 3]);
    const ids = [recId(1), recId(2)];
    const batchNever = await run({ action: 'withdraw', 'record-id': ids, execute: true }, { records: many(2), taskAnswers: [{ status: 2 }], ignore: true });
    assert.deepEqual([batchNever.st.polls, batchNever.it.readBack.reads], [30 + 3 * 3, 4]);
    const batchLag = await run({ action: 'withdraw', 'record-id': ids, execute: true }, { records: many(2), lag: 2 });
    assert.deepEqual([batchLag.st.polls, batchLag.it.readBack.reads, batchLag.it.outcome], [1, 3, 'VERIFIED_SUCCESS']);
    // the edit and the single withdrawal repeat the read-back the same way
    const edit = await run({ action: 'edit-price', 'sku-id': SKU, 'preset-price': '290', execute: true }, { records: [HOSTED], ignore: true });
    assert.deepEqual([edit.it.readBack.reads, edit.h.sleeps], [4, [2000, 2000, 2000]]);
    const single = await run({ action: 'withdraw', 'sku-id': SKU, execute: true }, { records: [HOSTED], ignore: true });
    assert.deepEqual([single.it.readBack.reads, single.h.sleeps], [4, [2000, 2000, 2000]]);
});

test('a batch withdrawal whose task ended unsuccessfully and left the records hosted → FAILED with the platform\'s words', async () => {
    const x = await run({ action: 'withdraw', 'record-id': [recId(1), recId(2)], execute: true }, {
        records: many(2), ignore: true, taskAnswers: [{ status: 3, result: { success: false, msg: '部分记录不可撤销' } }],
    });
    assert.equal(x.it.outcome, 'FAILED');
    assert.match(x.it.detail, /refused the object: the task finished unsuccessfully: 部分记录不可撤销/);
    assert.equal(x.st.writes.length, 1);
});

/** A run whose requests are answered by `faultFor(pathname)` where it returns something ({statusCode, headers, body} | {error} | {throws}), and by the simulated platform elsewhere. */
async function runFaulting(faultFor, cfg, opts) {
    const p = platform(cfg);
    const h = harness(p.handler);
    const seen = [];
    h.ctx.transportFactory = () => new HttpTransport({
        session, note: () => {},
        send: async (r) => {
            const u = new URL(r.url);
            seen.push(`${r.method} ${u.pathname.replace('/api/edith/', '')}`);
            const fault = faultFor(u.pathname);
            if (fault?.throws) throw fault.throws;
            if (fault) return fault;
            const entry = { method: r.method, pathname: u.pathname, search: u.search, rawBody: r.body ?? null, headers: r.headers, body: r.body ? JSON.parse(r.body) : null, query: Object.fromEntries(u.searchParams) };
            return { statusCode: 200, headers: {}, body: JSON.stringify(p.handler(entry)) };
        },
    });
    const out = await cmd.run({ 'plan-id': String(PLAN), ...opts, execute: true }, h.ctx);
    return { out, it: out.result.items[0], st: p.st, seen };
}

test('a failure while following a task: a login, risk-control, network or DevTools stop ends the read-back at once; any other read error is a note and the records still decide', async () => {
    const stops = [
        ['login (HTTP 401)', () => ({ statusCode: 401, headers: {}, body: '{}' }), 77],
        ['risk control (HTTP 461)', () => ({ statusCode: 461, headers: {}, body: '{}' }), 1],
        ['no answer (network failure)', () => ({ error: 'ECONNRESET' }), 1],
        ['DevTools closed', () => ({ throws: new XhsError('CDP_CLOSED', 'the DevTools connection is closed') }), 1],
        ['DevTools unreachable', () => ({ throws: new XhsError('CDP_UNREACHABLE', 'cannot reach the debugging endpoint') }), 1],
    ];
    const cases = [
        ['enrol', ENROLL, {}],
        ['batch withdrawal', { action: 'withdraw', 'record-id': [recId(1), recId(2)] }, { records: many(2) }],
    ];
    for (const [name, opts, cfg] of cases) {
        for (const [why, fault, code] of stops) {
            const x = await runFaulting((pathname) => (pathname === DETAIL ? fault() : null), cfg, opts);
            assert.equal(x.it.outcome, 'ACCEPTED_UNVERIFIED', `${name}: ${why}`);
            assert.match(x.it.detail, /the read-back failed/, `${name}: ${why}`);
            assert.equal(x.out.exitCode, code, `${name}: ${why}`);
            assert.equal(x.st.writes.length, 1, `${name}: ${why}`);
            assert.equal(x.seen.at(-1), 'GET long_task/task/detail', `${name}: ${why}: the records are not read after a stop`);
        }
        const soft = await runFaulting((pathname) => (pathname === DETAIL ? { statusCode: 200, headers: {}, body: JSON.stringify({ code: 500, success: false, msg: '服务繁忙' }) } : null), cfg, opts);
        assert.equal(soft.it.outcome, 'ACCEPTED_UNVERIFIED', name);
        assert.match(soft.it.detail, /the task could not be followed \(.*服务繁忙.*\); the records are read instead and nothing is submitted again/, name);
        assert.equal(soft.st.writes.length, 1, name);
        assert.equal(soft.out.exitCode, 1, name);
        assert.equal(soft.seen.at(-1), 'POST campaign/delegate/enroll/record/list', `${name}: the records are read although the task could not be followed`);
    }
});

test('the delegate checks on their own (not through the registry\'s key list): stray keys, flags, an entry that is not an object, the cap of 10 SKUs, equal presets', () => {
    const item = { new_item_id: ITEM, target_type: 1, target_id: SKU, preset_promotion_price: 30000, preset_detail_price: 30000 };
    const good = { plan_id: PLAN, items: [item] };
    assert.equal(delegateEnrollExtraProblem(good), null, 'equal presets are fine: the detail price may not EXCEED the promotion price');
    assert.match(delegateEnrollExtraProblem({ ...good, extra: 1 }), /extra/);
    assert.match(delegateEnrollExtraProblem({ ...good, force: true }), /continue anyway/);
    for (const entry of [5, null, 'x', [1]]) assert.match(delegateEnrollExtraProblem({ plan_id: PLAN, items: [entry] }), /an items entry must be an object/, JSON.stringify(entry));
    const ten = Array.from({ length: 10 }, (_, i) => ({ ...item, target_id: `sku-${String(i).padStart(10, '0')}` }));
    assert.equal(delegateEnrollExtraProblem({ plan_id: PLAN, items: ten }), null);
    assert.match(delegateEnrollExtraProblem({ plan_id: PLAN, items: [...ten, { ...item, target_id: 'sku-0000000011' }] }), /1 to 10 SKUs/);
    const edit = { recordId: 'rec-0000001', targetId: SKU, targetType: 1, presetPromotionPrice: 25000, presetDetailPrice: 25000 };
    assert.equal(delegatePriceEditProblem({ delegatePlanId: PLAN, items: [edit] }), null, 'equal presets');
    assert.match(delegatePriceEditProblem({ delegatePlanId: PLAN, items: [edit], extra: 1 }), /extra/);
    for (const entry of [5, null, 'x']) assert.match(delegatePriceEditProblem({ delegatePlanId: PLAN, items: [entry] }), /an items entry must be an object/, JSON.stringify(entry));
    assert.match(delegateWithdrawProblem({ delegatePlanId: PLAN, recordIds: ['rec-0000001'], extra: 1 }), /extra/);
    assert.match(delegateWithdrawProblem({ delegatePlanId: PLAN, recordIds: ['rec-0000001'], confirm: true }), /continue anyway/);
    assert.match(delegateWithdrawBatchExtraProblem({ plan_id: PLAN, record_ids: ['rec-0000001'], extra: 1 }), /extra/);
});

test('delegate edge cases of the messages and the report: a preset price above the SKU\'s says only that; a detail preset of 0 is reported as 0; a batch task still running after the first read-back says 30', async () => {
    const check = (opts, rec) => run({ action: 'edit-price', 'sku-id': SKU, check: true, ...opts }, { records: [rec] });
    assert.equal((await check({ 'preset-price': '400' }, HOSTED)).r.conflict, '预设活动价需≤ ¥350');
    const x = await run({ action: 'edit-price', 'sku-id': SKU, 'preset-price': '290', execute: true }, { records: [recordRow({ presetPromotionPrice: 300, presetDetailPrice: 0 })] });
    assert.equal(x.it.outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(x.it.state.presets, { before: { promotionFen: 30000, detailFen: 0 }, after: { promotionFen: 29000, detailFen: 0 } });
    const ids = [recId(1), recId(2)];
    const stuck = await run({ action: 'withdraw', 'record-id': ids, execute: true }, { records: many(2), taskAnswers: [{ status: 2 }] });
    assert.match(stuck.it.detail, /still running after 30 reads/);
    assert.deepEqual([stuck.st.polls, stuck.it.outcome, stuck.st.writes.length], [30, 'ACCEPTED_UNVERIFIED', 1]);
    // a task that finishes at the tenth read is seen finishing by the first read-back (the budget is 30 there, not 3)
    const slow = [...Array.from({ length: 9 }, () => ({ status: 2 })), { status: 3, result: { success: true, msg: 'Finished' } }];
    const done = await run({ action: 'withdraw', 'record-id': ids, execute: true }, { records: many(2), taskAnswers: slow });
    assert.deepEqual([done.it.outcome, done.st.polls], ['VERIFIED_SUCCESS', 10]);
    const enrolled = await run({ ...ENROLL, execute: true }, { taskAnswers: slow });
    assert.deepEqual([enrolled.it.outcome, enrolled.st.polls], ['VERIFIED_SUCCESS', 10]);
});

test('withdrawing by SKU on a plan that does not exist names the plan, not an unread list', async () => {
    const x = await run({ action: 'withdraw', 'sku-id': SKU, execute: true }, { plan: null });
    assert.deepEqual([x.it.outcome, x.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(x.it.detail, /平台没有长周期计划 700123/);
});

test('dry-execute (tools/dry-execute.mjs): enrol, edit and withdraw run their whole execution path through a transport that lets only reads through — the write is refused and reported, nothing reaches the platform', async () => {
    const cases = [
        [['--action', 'enroll', '--item-id', ITEM, '--sku-id', SKU, '--preset-price', '300'], {}, 'POST /api/edith/long_task/task/submit'],
        [['--action', 'edit-price', '--sku-id', SKU, '--preset-price', '290'], { records: [HOSTED] }, `POST ${PREFIX}/delegate/price/edit`],
        [['--action', 'withdraw', '--sku-id', SKU], { records: [HOSTED] }, `POST ${PREFIX}/delegate/withdraw`],
        [['--action', 'withdraw', '--record-id', 'rec-0000000000000000001', '--record-id', 'rec-0000000000000000002'], { records: [HOSTED, recordRow({ recordId: 'rec-0000000000000000002', targetId: SKU2, skuId: SKU2 })] }, 'POST /api/edith/long_task/task/submit'],
    ];
    for (const [argv, cfg, refusedRequest] of cases) {
        const p = platform(cfg);
        const r = await dryExecute({ mod: cmd, argv: ['--plan-id', String(PLAN), ...argv], env: {}, note: () => {}, makeTransport: transportOf(p.handler) });
        assert.equal(r.error, null, argv.join(' '));
        assert.deepEqual(r.refused, [refusedRequest], argv.join(' '));
        assert.equal(p.st.writes.length, 0, 'nothing reached the platform');
        assert.equal(r.result.items[0].outcome, 'INDETERMINATE');
    }
    // the run's own gate: no live record → STATE_CONFLICT, no send attempted
    const none = platform({ records: [] });
    const r = await dryExecute({ mod: cmd, argv: ['--plan-id', String(PLAN), '--action', 'withdraw', '--sku-id', SKU], env: {}, note: () => {}, makeTransport: transportOf(none.handler) });
    assert.deepEqual([r.refused, r.result.items[0].outcome], [[], 'STATE_CONFLICT']);
});
