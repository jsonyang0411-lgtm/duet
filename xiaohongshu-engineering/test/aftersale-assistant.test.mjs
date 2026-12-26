// 售后助手 (aftersale-assistant) against a simulated platform that copies what the real one answered on 2026-10-13 (docs/VALIDATION.md §三十五): the strategy LIST is camelCase and
// carries the platform's misspelling "assiatant", the templates, the detail and the records are snake_case, a template's own config text states the units of a strategy's numbers, a
// strategy's template exists by `type`, and no strategy has executed anything yet. Values are made up. What is asserted is what the command sends (method, path, query, body,
// signing — all as the after-sales app), what it returns or refuses, and that the shop's seller id is not in a default output.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpTransport } from '../src/http.mjs';
import { normalizeSession } from '../src/session.mjs';
import { decodeXsCommon } from '../src/sign.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import {
    ASSISTANT_APP, ASSISTANT_PAGE_SIZES, ASSISTANT_PATHS, DEFAULT_VIEWS, VIEWS, assertStrategyId, detailPath, detailQuery, pageSizeOf, recordsOf, recordsQuery, rowVsDetail, settingsOf,
    strategiesOf, strategiesQuery, strategyDetailOf, strategyIdsOf, strategyOf, strategyVsTemplate, summaryOf, templateFields, templateOf, templateView, templatesOf, unitOfField, viewsOf,
} from '../src/ark/aftersale-assistant.mjs';
import { GATE_KEYS, GATE_PATH } from '../src/ark/aftersale-lookup.mjs';
import * as cmd from '../src/commands/aftersale-assistant.mjs';

const session = normalizeSession({ cookie: 'a1=A1VALUE0123456789abc', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' });

// ── fixtures (made-up values in the real shapes) ──

const ok = (data) => ({ code: 0, success: true, msg: 'ok', data });
const SELLER = 'SELLER-ID-SECRET-0001';
const SUMMARY = { waitingHandleAfterSalesCount: 0, willOverdueAfterSalesCount: 0, reduceCustomerExpenses: '0.0 小时', totalExecutePrice: 0, totalExecuteOrderCount: 0 };

/** A formily form the way the platform sends it: the fields a strategy of this template has, with the page's component and display expression. */
const formText = (fields) => JSON.stringify({ type: 'formily', version: 1, key: 'TEST', data: { type: 'object', properties: fields } });
const FIELD = {
    strategyName: { type: 'string', title: '策略名称', name: 'strategyName', 'x-component': 'Input', default: "{{detail.strategyName || 'x'}}" },
    singleDayPriceLimit: { type: 'number', title: '每日退款上限', name: 'singleDayPriceLimit', 'x-component': 'InputNumberFen', display: '{{Formatter.formatMoneyFen(detail.singleDayPriceLimit)}}元' },
    singleApplyPriceLimit: { type: 'number', title: '每单退款上限', name: 'singleApplyPriceLimit', 'x-component': 'InputNumberFen', display: '{{Formatter.formatMoneyFen(detail.singleApplyPriceLimit)}}元' },
    signedTimeCondition: { type: 'number', title: '申请时间点', name: 'signedTimeCondition', 'x-component': 'ApplyTime', display: '签收后{{detail.signedTimeCondition/3600}}小时内' },
    paidTimeCondition: { type: 'number', title: '申请时间点', name: 'paidTimeCondition', 'x-component': 'ApplyTime', display: '支付完成后（商家设定）{{detail.paidTimeCondition/3600}}小时内' },
    returnReasonList: { title: '售后申请原因', name: 'returnReasonList', 'x-component': 'ReasonSelect', display: "{{(detail.returnReasonList||[]).map(item => item.reasonName).join('，')}}" },
    singleDayInterceptLimit: { type: 'number', title: '每日拦截上限', name: 'singleDayInterceptLimit', 'x-component': 'InputNumber', display: '{{detail.singleDayInterceptLimit}}次' },
    '[workTimeStartCondition, workTimeEndCondition]': { title: '工作时间段', 'x-component': 'WorkTimePeriod', display: '{{detail.workTimeStartCondition}}:00 - {{detail.workTimeEndCondition}}:00' },
};
const REASONS = [{ reasonId: 800028, reasonName: '原因甲' }, { reasonId: 800029, reasonName: '原因乙' }, { reasonId: 800030, reasonName: '原因丙' }];
const template = (type, over = {}) => ({
    type, name: `模板${type}`, desc: `模板${type}说明`, app_desc: `模板${type}手机说明`, action_type: type === 3 ? 2 : 1, action_type_name: type === 3 ? '同意退货申请' : '同意退款申请',
    return_type: type === 3 ? 1 : 5, return_type_name: type === 3 ? '退货' : '未发货仅退款', return_type_name_v2: type === 3 ? '退货退款' : '未发货仅退款',
    order_status: type === 3 ? 1 : 2, order_status_name: type === 3 ? '已发货' : '未发货', sort_id: type, app_sort_id: type, seller_quantity: 500 + type, reduce_expenses: '0.8 小时',
    return_reason_list: REASONS.map((r) => ({ reason_id: r.reasonId, reason_name: r.reasonName })),
    template_config_model_pc: formText(type === 3
        ? { strategyName: FIELD.strategyName, signedTimeCondition: FIELD.signedTimeCondition, singleDayPriceLimit: FIELD.singleDayPriceLimit, singleApplyPriceLimit: FIELD.singleApplyPriceLimit, returnReasonList: FIELD.returnReasonList }
        : { strategyName: FIELD.strategyName, paidTimeCondition: FIELD.paidTimeCondition, group: { type: 'void', properties: { '[workTimeStartCondition, workTimeEndCondition]': FIELD['[workTimeStartCondition, workTimeEndCondition]'] } },
            singleDayPriceLimit: FIELD.singleDayPriceLimit, singleApplyPriceLimit: FIELD.singleApplyPriceLimit, singleDayInterceptLimit: FIELD.singleDayInterceptLimit, returnReasonList: FIELD.returnReasonList }),
    template_config_model_app: '{"type":"formily"}',
    ...over,
});
const TEMPLATES = [template(3, { hot_tag: true }), template(1, { category_list: [{ category_id: 'CAT-1', category_name: '类目甲' }], strategy_top_tips: '{{"color":"#FD6321"}}' })];

/** A strategy as the LIST sends it (camelCase). */
const strategy = (id, type, over = {}) => ({
    sellerId: SELLER, strategyId: id, strategyName: `策略${id}`, status: 1, type, strategyTemplateName: `模板${type}`, actionType: type === 3 ? 2 : 1, actionTypeName: type === 3 ? '同意退货申请' : '同意退款申请',
    returnType: type === 3 ? 1 : 5, returnTypeName: type === 3 ? '退货' : '未发货仅退款', orderStatus: type === 3 ? 1 : 2, orderStatusName: type === 3 ? '已发货' : '未发货',
    priority: 1, canEdit: true, version: 1, paidTimeCondition: type === 3 ? 0 : 18000, signedTimeCondition: type === 3 ? 345600 : undefined, workTimeStartCondition: 0, workTimeEndCondition: 0,
    singleApplyPriceLimit: 300000, singleDayPriceLimit: 3000000, singleDayInterceptLimit: 0, filterAbnormalAfterSaleOrder: true,
    assistantTemplateTypeDesc: `模板${type}说明`, assistantTemplateTypeAppDesc: `模板${type}手机说明`,
    returnReasonList: REASONS.slice(0, 2),
    ...over,
});
const STRATEGIES = [strategy(1000001, 3), strategy(1000002, 1)];
const snakeKeys = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`), Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? snakeKeys(x) : x)) : v]));
const detailOf = (s) => ({ success: true, error_code: 0, assiatant_strategy: { ...snakeKeys(s), sign_auto_receive_n_hour: 0 } });

// ── the simulated platform ──

/** cfg: strategies, templates, summary, records (id → rows), pageSize behaviour, break (name → fn(answer) → answer) */
function platform(cfg = {}) {
    const strategies = cfg.strategies ?? STRATEGIES;
    const templates = cfg.templates ?? TEMPLATES;
    return (r) => {
        const key = `${r.method} ${r.path}`;
        let a;
        if (key === 'GET assistant/execute_summary') a = ok(cfg.summary ?? SUMMARY);
        else if (key === 'GET assistant/query_assistant_strategy') {
            const q = new URLSearchParams(r.search);
            const size = Number(q.get('page_size'));
            const page = Number(q.get('page_no'));
            a = ok({ success: true, errorCode: 0, assiatantStrategyList: strategies.slice((page - 1) * size, page * size), total: strategies.length });
        } else if (key === 'GET assistant/template') a = ok({ assiatant_template_list: templates });
        else if (r.method === 'GET' && r.path.startsWith('after-sales/assistant/assistant_strategy_detail/')) {
            const id = Number(r.path.split('/').pop());
            const s = strategies.find((x) => x.strategyId === id);
            a = s ? ok(cfg.detail ? cfg.detail(s) : detailOf(s)) : { code: -1, success: false, msg: '策略不存在', data: null };
        } else if (key === 'GET after_sale/assistant/execute_record') {
            const q = new URLSearchParams(r.search);
            const rows = (cfg.records ?? {})[q.get('strategy_id')] ?? [];
            const size = Number(q.get('page_size'));
            const page = Number(q.get('page_no'));
            a = ok({ total: rows.length, assiatant_strategy_execute_record_list: rows.slice((page - 1) * size, page * size) });
        } else if (key === 'POST after-sales/gray/config/get_by_scene_keys') {
            a = ok({ success: true, code: 0, configs: { ...Object.fromEntries(r.body.scene_keys.map((k) => [k, cfg.gate ?? 1])), arbitration: 1 } });
        } else throw new Error(`unexpected request ${key}`);
        return cfg.break?.[r.path] ? cfg.break[r.path](a) : a;
    };
}

function harness(handler) {
    const seen = [];
    const notes = [];
    const ctx = {
        env: {},
        note: (m) => notes.push(m),
        transportFactory: () => new HttpTransport({
            session, note: () => {},
            send: async (r) => {
                const u = new URL(r.url);
                const entry = { method: r.method, path: u.pathname.replace('/api/edith/', ''), search: u.search, body: r.body ? JSON.parse(r.body) : null, headers: r.headers, url: r.url };
                seen.push(entry);
                const answer = handler(entry);
                return { statusCode: answer.__status ?? 200, headers: {}, body: JSON.stringify(answer) };
            },
        }),
    };
    return { ctx, seen, notes };
}
const runWith = async (opts, cfg) => { const h = harness(platform(cfg)); const out = await cmd.run(opts, h.ctx); return { out, h }; };
const failsWith = async (opts, cfg, check) => { const h = harness(platform(cfg)); await assert.rejects(() => cmd.run(opts, h.ctx), check); return h; };
const usage = (e) => e.code === 'USAGE' && e.exitCode === 2;
const mismatch = (e) => e.code === 'SCHEMA_MISMATCH';
const reqs = (h) => h.seen.map((r) => `${r.method} ${r.path}${r.search}`);

// ════════ requests and options ════════

test('the paths, queries and bodies are the page\'s: the detail has the id in the path and strategy_id in the query, the record path is after_sale (underscore)', () => {
    assert.equal(ASSISTANT_PATHS.summary, 'edith:/assistant/execute_summary');
    assert.equal(ASSISTANT_PATHS.strategies, 'edith:/assistant/query_assistant_strategy');
    assert.equal(ASSISTANT_PATHS.templates, 'edith:/assistant/template');
    assert.equal(ASSISTANT_PATHS.records, 'edith:/after_sale/assistant/execute_record');
    assert.equal(detailPath('7654321'), 'edith:/after-sales/assistant/assistant_strategy_detail/7654321');
    assert.deepEqual(detailQuery('7654321'), { strategy_id: 7654321 });
    assert.deepEqual(strategiesQuery({ page: 2, size: 15 }), { page_no: 2, page_size: 15 });
    assert.deepEqual(recordsQuery('7', { page: 1, size: 10 }), { strategy_id: 7, page_no: 1, page_size: 10 });
    assert.deepEqual(Object.keys(recordsQuery('7', { page: 1, size: 10 })), ['strategy_id', 'page_no', 'page_size'], 'the page\'s key order');
    assert.equal(ASSISTANT_APP, 'fulfillmentaftersaleark');
});

test('strategy ids are digits, never a path; page sizes are the page\'s five; views are the named ones', () => {
    for (const bad of ['', '0', '-1', 'a1', '1/2', '../1', '1.5', ' ', '12345678901234567890']) assert.throws(() => assertStrategyId(bad), usage, bad);
    assert.equal(assertStrategyId(' 42 '), '42');
    assert.deepEqual(strategyIdsOf({ strategy: ['1,2', '2 3'] }), ['1', '2', '3']);
    assert.equal(strategyIdsOf({}), null);
    assert.throws(() => strategyIdsOf({ strategy: [','] }), usage);
    assert.equal(pageSizeOf({}), 15);
    for (const n of ASSISTANT_PAGE_SIZES) assert.equal(pageSizeOf({ 'page-size': String(n) }), n);
    for (const bad of ['0', '5', '16', '100', 'x', '']) assert.throws(() => pageSizeOf({ 'page-size': bad }), usage, bad);
    assert.deepEqual(viewsOf({}), [...DEFAULT_VIEWS]);
    assert.deepEqual(viewsOf({ view: ['all'] }), [...VIEWS]);
    assert.deepEqual(viewsOf({ view: ['records,summary'] }), ['summary', 'records'], 'in the canonical order');
    assert.throws(() => viewsOf({ view: ['strategies,foo'] }), usage);
    assert.throws(() => viewsOf({ view: [' '] }), usage);
});

// ════════ parsers: strict ════════

test('summaryOf: the four figures are numbers — a missing one is a changed answer, not 0 — and the amount carries 分 and 元', () => {
    const s = summaryOf({ ...SUMMARY, totalExecutePrice: 12345 });
    assert.deepEqual(s.totalExecutePrice, { fen: 12345, yuan: 123.45 });
    assert.deepEqual([s.waitingHandleAfterSales, s.willOverdueAfterSales, s.totalExecuteOrders, s.reduceCustomerExpenses, s.otherKeys], [0, 0, 0, '0.0 小时', []]);
    for (const k of ['waitingHandleAfterSalesCount', 'willOverdueAfterSalesCount', 'totalExecutePrice', 'totalExecuteOrderCount']) {
        assert.throws(() => summaryOf({ ...SUMMARY, [k]: undefined }), mismatch, k);
        assert.throws(() => summaryOf({ ...SUMMARY, [k]: '0' }), mismatch, `${k} as text`);
        assert.throws(() => summaryOf({ ...SUMMARY, [k]: null }), mismatch, `${k} null`);
    }
    for (const bad of [undefined, null, [], 'x']) assert.throws(() => summaryOf(bad), mismatch);
    assert.throws(() => summaryOf({ ...SUMMARY, reduceCustomerExpenses: 5 }), mismatch);
    assert.deepEqual(summaryOf({ ...SUMMARY, extra: 1, zeta: 2 }).otherKeys, ['extra', 'zeta']);
    assert.equal(summaryOf({ ...SUMMARY, reduceCustomerExpenses: undefined }).reduceCustomerExpenses, null);
});

test('strategiesOf: inner success true and errorCode 0, the list under the platform\'s spelling, a numeric total; the seller id is not in a row; unknown keys are named', () => {
    const ok1 = strategiesOf({ success: true, errorCode: 0, assiatantStrategyList: STRATEGIES, total: 2 });
    assert.equal(ok1.total, 2);
    const r = ok1.rows[0];
    assert.deepEqual([r.strategyId, r.strategyName, r.status, r.enabled, r.type, r.actionType, r.returnType, r.orderStatus], [1000001, '策略1000001', 1, true, 3, 2, 1, 1]);
    assert.deepEqual(r.returnReasons, REASONS.slice(0, 2));
    assert.equal(JSON.stringify(ok1).includes(SELLER), false, 'no seller id');
    assert.equal('sellerId' in r, false);
    assert.deepEqual(r.otherKeys, []);
    assert.equal(strategiesOf({ success: true, errorCode: 0, assiatantStrategyList: [{ ...STRATEGIES[0], mystery: 1 }], total: 1 }).rows[0].otherKeys.join(), 'mystery');
    assert.equal(strategiesOf({ success: true, errorCode: 0, assiatantStrategyList: [{ ...STRATEGIES[0], status: 2 }], total: 1 }).rows[0].enabled, false, 'status other than 1 is not enabled');
    const good = { success: true, errorCode: 0, assiatantStrategyList: STRATEGIES, total: 2 };
    for (const bad of [undefined, null, [], { ...good, success: false }, { ...good, success: undefined }, { ...good, errorCode: 1 }, { ...good, errorCode: undefined }, { ...good, assiatantStrategyList: undefined },
        { ...good, assiatantStrategyList: null }, { ...good, assiatantStrategyList: {} }, { ...good, assistantStrategyList: STRATEGIES, assiatantStrategyList: undefined }, { ...good, total: undefined }, { ...good, total: '2' }, { ...good, total: -1 },
        { ...good, assiatantStrategyList: [STRATEGIES[0], STRATEGIES[0]] }, { ...good, assiatantStrategyList: [null] }]) {
        assert.throws(() => strategiesOf(bad), mismatch, JSON.stringify(bad)?.slice(0, 90));
    }
    // a row: the required keys and every typed key
    for (const k of ['strategyId', 'strategyName', 'status', 'type']) assert.throws(() => strategyOf({ ...STRATEGIES[0], [k]: undefined }), mismatch, k);
    assert.throws(() => strategyOf({ ...STRATEGIES[0], strategyName: '' }), mismatch);
    assert.throws(() => strategyOf({ ...STRATEGIES[0], strategyId: '1000001' }), mismatch, 'a numeric id');
    assert.throws(() => strategyOf({ ...STRATEGIES[0], singleDayPriceLimit: '3000000' }), mismatch);
    assert.throws(() => strategyOf({ ...STRATEGIES[0], canEdit: 'yes' }), mismatch);
    assert.throws(() => strategyOf({ ...STRATEGIES[0], returnReasonList: [{ reasonId: 1 }] }), mismatch);
    assert.throws(() => strategyOf({ ...STRATEGIES[0], returnReasonList: [{ reasonId: 1, reasonName: 'a' }, { reasonId: 1, reasonName: 'b' }] }), mismatch);
});

test('strategyDetailOf: success true and error_code 0, assiatant_strategy an object, and it is THE strategy asked for', () => {
    const d = strategyDetailOf(detailOf(STRATEGIES[0]), '1000001');
    assert.deepEqual([d.strategyId, d.signAutoReceiveNHour, d.returnReasons.length, 'sellerId' in d], [1000001, 0, 2, false]);
    for (const bad of [undefined, null, {}, { success: false, error_code: 0, assiatant_strategy: {} }, { success: true, error_code: 5, assiatant_strategy: detailOf(STRATEGIES[0]).assiatant_strategy }, { success: true, error_code: 0 },
        { success: true, error_code: 0, assiatant_strategy: null }, { success: true, error_code: 0, assiatant_strategy: [] }]) {
        assert.throws(() => strategyDetailOf(bad, '1000001'), mismatch, JSON.stringify(bad)?.slice(0, 80));
    }
    assert.throws(() => strategyDetailOf(detailOf(STRATEGIES[1]), '1000001'), (e) => mismatch(e) && /not 1000001/.test(e.message));
});

test('templatesOf: the list under the platform\'s spelling, required keys, unique types; the config texts are sizes, never the text; excluded categories and optional keys are read', () => {
    const ts = templatesOf({ assiatant_template_list: TEMPLATES });
    assert.equal(ts.length, 2);
    const t3 = ts.find((t) => t.type === 3);
    assert.deepEqual([t3.name, t3.actionType, t3.returnType, t3.orderStatus, t3.hotTag, t3.returnTypeNameV2], ['模板3', 2, 1, 1, true, '退货退款']);
    assert.equal(t3.templateConfigModelPcBytes, TEMPLATES[0].template_config_model_pc.length);
    assert.equal(t3.returnReasons.length, 3);
    const t1 = ts.find((t) => t.type === 1);
    assert.deepEqual(t1.excludedCategories, [{ categoryId: 'CAT-1', categoryName: '类目甲' }]);
    assert.equal(t1.strategyTopTips, '{{"color":"#FD6321"}}');
    const shown = templateView(t3);
    assert.equal('templateConfigModelPc' in shown, false, 'the config text is not in the view');
    assert.ok(shown.form.length >= 4);
    for (const bad of [undefined, null, {}, { assiatant_template_list: null }, { assiatant_template_list: {} }, { assistant_template_list: TEMPLATES }, { assiatant_template_list: [TEMPLATES[0], TEMPLATES[0]] },
        { assiatant_template_list: [null] }, { assiatant_template_list: [{ ...TEMPLATES[0], type: undefined }] }, { assiatant_template_list: [{ ...TEMPLATES[0], name: undefined }] },
        { assiatant_template_list: [{ ...TEMPLATES[0], action_type: '2' }] }, { assiatant_template_list: [{ ...TEMPLATES[0], hot_tag: 'true' }] },
        { assiatant_template_list: [{ ...TEMPLATES[0], category_list: [{ category_id: 'x' }] }] }, { assiatant_template_list: [{ ...TEMPLATES[0], template_config_model_pc: 5 }] }]) {
        assert.throws(() => templatesOf(bad), mismatch, JSON.stringify(bad)?.slice(0, 90));
    }
    // the wire mixes snake_case with a camelCase key (logisticAutoReturnsNodeName) — both read
    assert.equal(templateOf({ ...TEMPLATES[0], logisticAutoReturnsNodeName: '快递拦截成功' }).logisticAutoReturnsNodeName, '快递拦截成功');
});

// ════════ units from the template's own config ════════

test('unitOfField: 分 from InputNumberFen or formatMoneyFen, seconds from /3600 or /86400 of THIS field, hour of day from the work period, count from 次 — and nothing else is guessed', () => {
    assert.deepEqual(unitOfField('singleDayPriceLimit', FIELD.singleDayPriceLimit), { unit: 'fen', shownAs: 'yuan' });
    assert.deepEqual(unitOfField('x', { display: '{{Formatter.formatMoneyFen(detail.x)}}元' }), { unit: 'fen', shownAs: 'yuan' });
    assert.deepEqual(unitOfField('signedTimeCondition', FIELD.signedTimeCondition), { unit: 'seconds', shownAs: 'hours' });
    assert.deepEqual(unitOfField('signedTimeCondition', { display: '签收后{{detail.signedTimeCondition/86400}}天内申请' }), { unit: 'seconds', shownAs: 'days' });
    assert.deepEqual(unitOfField('workTimeStartCondition', FIELD['[workTimeStartCondition, workTimeEndCondition]']), { unit: 'hour-of-day', shownAs: 'hour' });
    assert.deepEqual(unitOfField('singleDayInterceptLimit', FIELD.singleDayInterceptLimit), { unit: 'count', shownAs: 'times' });
    assert.deepEqual(unitOfField('signAutoReceiveNHour', {}), { unit: 'hours', shownAs: 'hours' });
    assert.equal(unitOfField('priority', { display: '{{detail.priority}}' }), null);
    assert.equal(unitOfField('paidTimeCondition', { display: '{{detail.signedTimeCondition/3600}}' }), null, 'another field\'s expression is not this field\'s unit');
    assert.equal(unitOfField('a.b', { display: '{{detail.aXb/3600}}' }), null, 'a field name is not a regular expression');
    assert.equal(unitOfField('x', {}), null);
});

test('templateFields reads a nested form and the "[a, b]" pair of the work period; a config that is not JSON or has no form is reported, not thrown', () => {
    const f = templateFields(templateOf(TEMPLATES[1]));
    assert.deepEqual(f.fields.map((x) => x.field), ['strategyName', 'paidTimeCondition', 'workTimeStartCondition', 'workTimeEndCondition', 'singleDayPriceLimit', 'singleApplyPriceLimit', 'singleDayInterceptLimit', 'returnReasonList']);
    assert.deepEqual(f.fields.find((x) => x.field === 'singleDayPriceLimit'), { field: 'singleDayPriceLimit', title: '每日退款上限', component: 'InputNumberFen', display: '{{Formatter.formatMoneyFen(detail.singleDayPriceLimit)}}元', unit: 'fen', shownAs: 'yuan' });
    assert.equal(f.problem, null);
    assert.match(templateFields(templateOf({ ...TEMPLATES[0], template_config_model_pc: 'not json' })).problem, /not JSON/);
    assert.match(templateFields(templateOf({ ...TEMPLATES[0], template_config_model_pc: '{"data":{}}' })).problem, /no form/);
    assert.match(templateFields({}).problem, /no template_config_model_pc/);
});

test('settingsOf: each setting in the unit the template states — 分 → 元, seconds → hours and days, the hour of the day — and what the template does not describe goes to other', () => {
    const s = strategyOf(STRATEGIES[0]);
    const t = templateOf(TEMPLATES[0]);
    const { settings, other, source } = settingsOf(s, t);
    const byField = Object.fromEntries(settings.map((x) => [x.field, x]));
    assert.deepEqual(byField.singleDayPriceLimit, { field: 'singleDayPriceLimit', title: '每日退款上限', value: 3000000, unit: 'fen', yuan: 30000 });
    assert.equal(byField.singleApplyPriceLimit.yuan, 3000);
    assert.deepEqual([byField.signedTimeCondition.unit, byField.signedTimeCondition.hours, byField.signedTimeCondition.days, byField.signedTimeCondition.shownAs], ['seconds', 96, 4, 'hours']);
    assert.equal('strategyName' in byField, false);
    assert.equal('returnReasonList' in byField, false);
    assert.ok(other.paidTimeCondition === 0 || other.paidTimeCondition === undefined, 'a field the template does not describe is not given a unit');
    assert.match(source, /template config/);
    const w = settingsOf(strategyOf(STRATEGIES[1]), templateOf(TEMPLATES[1]));
    const wf = Object.fromEntries(w.settings.map((x) => [x.field, x]));
    assert.deepEqual([wf.paidTimeCondition.hours, wf.workTimeStartCondition.unit, wf.workTimeStartCondition.hourOfDay, wf.singleDayInterceptLimit.unit], [5, 'hour-of-day', 0, 'count']);
    assert.deepEqual(settingsOf(s, null), { settings: [], other: {}, source: null });
});

// ════════ strategy against template, list row against detail ════════

test('strategyVsTemplate: the template by type, and every field and name that must be the template\'s — a difference is named, a missing template is a difference', () => {
    const ts = templatesOf({ assiatant_template_list: TEMPLATES });
    const s = strategyOf(STRATEGIES[0]);
    const agree = strategyVsTemplate(s, ts);
    assert.deepEqual([agree.template.type, agree.differences], [3, []]);
    const cases = [
        [{ actionType: 9 }, /actionType/], [{ returnType: 4 }, /returnType: strategy 4/], [{ orderStatus: 2 }, /orderStatus/], [{ actionTypeName: '别的' }, /actionTypeName/], [{ orderStatusName: '别的' }, /orderStatusName/],
        [{ returnTypeName: '别的' }, /returnTypeName/], [{ strategyTemplateName: '别的' }, /template name/], [{ assistantTemplateTypeDesc: '别的' }, /desc/], [{ assistantTemplateTypeAppDesc: '别的' }, /app_desc/],
        [{ returnReasonList: [{ reasonId: 999, reasonName: '原因甲' }] }, /reason 999 is not among/], [{ returnReasonList: [{ reasonId: 800028, reasonName: '改名了' }] }, /reason 800028/],
    ];
    for (const [over, re] of cases) assert.match(strategyVsTemplate(strategyOf({ ...STRATEGIES[0], ...over }), ts).differences.join('|'), re, JSON.stringify(over));
    assert.equal(strategyVsTemplate(strategyOf({ ...STRATEGIES[0], returnTypeName: '退货退款' }), ts).differences.length, 0, 'the v2 name is accepted too');
    const none = strategyVsTemplate(strategyOf(strategy(5, 99)), ts);
    assert.deepEqual([none.template, none.differences.length], [null, 1]);
    assert.match(none.differences[0], /no template of type 99/);
});

test('rowVsDetail: what both carry must be equal; the keys only one has are listed', () => {
    const row = strategyOf(STRATEGIES[0]);
    const detail = strategyDetailOf(detailOf(STRATEGIES[0]), '1000001');
    assert.deepEqual(rowVsDetail(row, detail), { differing: [], onlyInRow: [], onlyInDetail: ['signAutoReceiveNHour'] });
    const other = strategyDetailOf(detailOf({ ...STRATEGIES[0], singleDayPriceLimit: 1, returnReasonList: [REASONS[2]] }), '1000001');
    assert.deepEqual(rowVsDetail(row, other).differing, ['returnReasons', 'singleDayPriceLimit']);
});

// ════════ the execution records ════════

test('recordsOf: both lists present, a numeric total not below the rows; a row\'s fields typed under either spelling; the amounts are 分 with 元 beside them', () => {
    const empty = recordsOf({ total: 0, assiatant_strategy_execute_record_list: [] });
    assert.deepEqual(empty, { total: 0, rows: [] });
    const snake = recordsOf({ total: 1, assiatant_strategy_execute_record_list: [{ package_id: 'P1', returns_id: 'R1', return_type_name: '退货', return_reason: '原因', order_status_name: '已发货', order_price: 1999, return_price: 1000, mystery: 1 }] });
    assert.deepEqual(snake.rows[0], { packageId: 'P1', returnsId: 'R1', returnTypeName: '退货', returnReason: '原因', orderStatusName: '已发货', orderPrice: 1999, returnPrice: 1000, orderPriceYuan: 19.99, returnPriceYuan: 10, otherKeys: ['mystery'] });
    const camel = recordsOf({ total: 1, assiatant_strategy_execute_record_list: [{ packageId: 'P1', returnsId: 'R1', orderPrice: 100 }] });
    assert.deepEqual([camel.rows[0].packageId, camel.rows[0].orderPriceYuan, camel.rows[0].otherKeys], ['P1', 1, []]);
    for (const bad of [undefined, null, {}, { total: 0 }, { total: 0, assiatant_strategy_execute_record_list: null }, { total: 0, assiatant_strategy_execute_record_list: {} }, { assiatant_strategy_execute_record_list: [] },
        { total: '0', assiatant_strategy_execute_record_list: [] }, { total: -1, assiatant_strategy_execute_record_list: [] }, { total: 0, assiatant_strategy_execute_record_list: [{}] },
        { total: 1, assiatant_strategy_execute_record_list: [null] }, { total: 1, assiatant_strategy_execute_record_list: [{ order_price: '19.99' }] }, { total: 1, assistant_strategy_execute_record_list: [] }]) {
        assert.throws(() => recordsOf(bad), mismatch, JSON.stringify(bad)?.slice(0, 90));
    }
});

// ════════ the command ════════

test('default: the summary, the strategies (page 1 of 15) and the templates — three requests, signed as the after-sales app, nothing the page does not send; no seller id, no config text', async () => {
    const { out, h } = await runWith({}, {});
    assert.deepEqual(reqs(h), ['GET assistant/execute_summary', 'GET assistant/query_assistant_strategy?page_no=1&page_size=15', 'GET assistant/template']);
    for (const r of h.seen) assert.equal(decodeXsCommon(r.headers['x-s-common']).x3, 'fulfillmentaftersaleark', r.path);
    const r = out.result;
    assert.deepEqual(r.views, ['summary', 'strategies', 'templates']);
    assert.equal(r.summary.totalExecuteOrders, 0);
    assert.deepEqual([r.strategies.total, r.strategies.read, r.strategies.complete, r.strategies.rows.length], [2, 2, true, 2]);
    const s = r.strategies.rows[0];
    assert.deepEqual([s.template, s.templateAgreement], [{ type: 3, name: '模板3' }, 'agrees']);
    const f = Object.fromEntries(s.settings.map((x) => [x.field, x]));
    assert.deepEqual([f.singleDayPriceLimit.yuan, f.signedTimeCondition.hours], [30000, 96]);
    assert.equal(r.templates.count, 2);
    assert.equal(JSON.stringify(r).includes(SELLER), false);
    assert.equal(JSON.stringify(r).includes('formily'), false, 'the templates\' configuration text is not in the output');
    assert.equal(JSON.stringify(r.templates.rows).includes('templateConfigModelPc"'), false);
    assert.equal(r.templates.rows[0].templateConfigModelPcBytes > 0, true);
    assert.deepEqual([r.complete, r.problems, out.sensitive], [true, [], false]);
    assert.match(r.units.money, /分/);
    assert.equal(h.notes.some((n) => /INCOMPLETE/.test(n)), false);
});

test('--view all: detail and records of every listed strategy, then the gray switch with the page\'s own key list; every request is a registered read', async () => {
    const { out, h } = await runWith({ view: ['all'] }, {});
    assert.deepEqual(reqs(h), [
        'GET assistant/execute_summary', 'GET assistant/query_assistant_strategy?page_no=1&page_size=15', 'GET assistant/template',
        'GET after-sales/assistant/assistant_strategy_detail/1000001?strategy_id=1000001', 'GET after-sales/assistant/assistant_strategy_detail/1000002?strategy_id=1000002',
        'GET after_sale/assistant/execute_record?strategy_id=1000001&page_no=1&page_size=15', 'GET after_sale/assistant/execute_record?strategy_id=1000002&page_no=1&page_size=15',
        'POST after-sales/gray/config/get_by_scene_keys',
    ]);
    assert.deepEqual(h.seen[7].body, { scene_keys: [...GATE_KEYS.assistant] });
    assert.equal(GATE_PATH, 'edith:/after-sales/gray/config/get_by_scene_keys');
    for (const r of h.seen) assert.equal(isReadRequest(r.method, new URL(r.url).pathname, r.body), true, `${r.method} ${r.path} is a registered read`);
    const r = out.result;
    assert.deepEqual(r.details.map((d) => [d.strategyId, d.agreement.withTemplate, d.agreement.withListRow.differing]), [[1000001, 'agrees', []], [1000002, 'agrees', []]]);
    assert.deepEqual(r.details[0].agreement.withListRow.onlyInDetail, ['signAutoReceiveNHour']);
    assert.deepEqual(r.records.map((x) => [x.strategyId, x.total, x.read, x.complete]), [['1000001', 0, 0, true], ['1000002', 0, 0, true]]);
    assert.deepEqual([r.gates.switches, r.gates.enabled, r.gates.missing, r.gates.others], [{ abnormal_after_sale: 1 }, { abnormal_after_sale: true }, [], { arbitration: 1 }]);
    assert.match(r.gates.meaning.abnormal_after_sale, /abnormal/);
    assert.equal(r.comparison.recordsTotalAcrossStrategies, 0);
    assert.equal(r.comparison.executedOrdersInSummary, 0);
    assert.equal(JSON.stringify(r).includes(SELLER), false);
    assert.deepEqual(r.problems, []);
});

test('--strategy: checked against the list first (NOT_FOUND after the list, nothing per strategy asked), implies detail and records, and reads only those', async () => {
    const h = await failsWith({ strategy: ['999'] }, {}, (e) => e.code === 'NOT_FOUND' && /999/.test(e.message));
    assert.deepEqual(reqs(h).filter((x) => /assistant_strategy_detail|execute_record/.test(x)), [], 'no per-strategy request for an unknown id');
    const { out, h: g } = await runWith({ strategy: ['1000002'] }, {});
    assert.deepEqual(out.result.views, ['strategies', 'templates', 'detail', 'records']);
    assert.deepEqual(out.result.details.map((d) => d.strategyId), [1000002]);
    assert.deepEqual(out.result.records.map((x) => x.strategyId), ['1000002']);
    assert.equal(reqs(g).filter((x) => /assistant_strategy_detail/.test(x)).length, 1);
    await failsWith({ strategy: ['1'], view: ['summary'] }, {}, usage);
});

test('paging: a list longer than a page is read to its total with --all; a total that changes or a repeated page is reported', async () => {
    const many = Array.from({ length: 12 }, (_, i) => strategy(2000500 + i, i % 2 ? 1 : 3));
    const { out, h } = await runWith({ view: ['strategies'], all: true, 'page-size': '10' }, { strategies: many });
    assert.deepEqual(reqs(h).filter((x) => /query_assistant_strategy/.test(x)), ['GET assistant/query_assistant_strategy?page_no=1&page_size=10', 'GET assistant/query_assistant_strategy?page_no=2&page_size=10']);
    assert.deepEqual([out.result.strategies.total, out.result.strategies.read, out.result.strategies.pages, out.result.strategies.complete], [12, 12, 2, true]);
    // one page only: incomplete, said
    const one = await runWith({ view: ['strategies'], 'page-size': '10' }, { strategies: many });
    assert.deepEqual([one.out.result.strategies.read, one.out.result.strategies.complete], [10, false]);
    assert.ok(one.h.notes.some((n) => /INCOMPLETE/.test(n)));
    assert.equal(one.out.result.complete, false);
});

test('records are paged with the page size and the page\'s key order; rows come through with their units', async () => {
    const rec = Array.from({ length: 3 }, (_, i) => ({ package_id: `P${i}`, returns_id: `R${i}`, return_type_name: '退货', return_reason: '原因', order_status_name: '已发货', order_price: 1000 + i, return_price: 500 }));
    const { out, h } = await runWith({ strategy: ['1000001'], view: ['records'], 'page-size': '10' }, { records: { 1000001: rec } });
    assert.deepEqual(reqs(h).filter((x) => /execute_record/.test(x)), ['GET after_sale/assistant/execute_record?strategy_id=1000001&page_no=1&page_size=10']);
    const r = out.result.records[0];
    assert.deepEqual([r.total, r.read, r.complete, r.rows[0].orderPriceYuan, r.rows[2].orderPrice], [3, 3, true, 10, 1002]);
});

test('a strategy that disagrees with its template, or a detail that disagrees with its list row, is a named problem — [INCOMPLETE], complete false — not an error', async () => {
    const drift = [strategy(1000001, 3, { actionType: 7 }), STRATEGIES[1]];
    const a = await runWith({}, { strategies: drift });
    assert.equal(a.out.result.complete, false);
    assert.ok(a.out.result.problems.some((p) => /strategy 1000001 against its template: actionType/.test(p)));
    assert.match(a.out.result.strategies.rows[0].templateAgreement[0], /actionType/);
    assert.ok(a.h.notes.some((n) => /\[INCOMPLETE\] aftersale-assistant/.test(n)));
    const b = await runWith({ view: ['detail'], strategy: ['1000001'] }, { detail: (s) => detailOf({ ...s, singleDayPriceLimit: 5 }) });
    assert.ok(b.out.result.problems.some((p) => /list row and the detail disagree on singleDayPriceLimit/.test(p)));
});

test('a changed answer is refused whole, with nothing half-reported: each view\'s missing list or inner failure', async () => {
    const cases = [
        { break: { 'assistant/execute_summary': () => ok({ waitingHandleAfterSalesCount: 0 }) } },
        { break: { 'assistant/query_assistant_strategy': () => ok({ success: true, errorCode: 0, total: 0 }) } },
        { break: { 'assistant/query_assistant_strategy': () => ok({ success: false, errorCode: 5, assiatantStrategyList: [], total: 0 }) } },
        { break: { 'assistant/template': () => ok({}) } },
        { break: { 'assistant/template': () => ok({ assiatant_template_list: [{ type: 3 }] }) } },
    ];
    for (const cfg of cases) await failsWith({}, cfg, mismatch);
    await failsWith({ view: ['detail'], strategy: ['1000001'] }, { break: { 'after-sales/assistant/assistant_strategy_detail/1000001': () => ok({ success: true, error_code: 0 }) } }, mismatch);
    await failsWith({ view: ['records'], strategy: ['1000001'] }, { break: { 'after_sale/assistant/execute_record': () => ok({ total: 0 }) } }, mismatch);
    await failsWith({ view: ['gates'] }, { break: { 'after-sales/gray/config/get_by_scene_keys': () => ok({ success: true, code: 0 }) } }, mismatch);
});

test('a platform failure is the platform\'s words, once; a business no in the envelope is PLATFORM_ERROR (no refusal is waved through here)', async () => {
    const h = await failsWith({}, { break: { 'assistant/execute_summary': () => ({ code: -1, success: false, msg: '服务异常' }) } }, (e) => e.code === 'PLATFORM_ERROR' && /服务异常/.test(e.message));
    assert.equal(h.seen.length, 1, 'nothing else was asked');
});

test('a gray key the platform does not name is null and a problem, never "off"', async () => {
    const { out } = await runWith({ view: ['gates'] }, { break: { 'after-sales/gray/config/get_by_scene_keys': () => ok({ success: true, code: 0, configs: { other_key: 0 } }) } });
    assert.deepEqual([out.result.gates.switches, out.result.gates.enabled, out.result.gates.missing], [{ abnormal_after_sale: null }, { abnormal_after_sale: null }, ['abnormal_after_sale']]);
    assert.ok(out.result.problems.some((p) => /abnormal_after_sale/.test(p)));
});

test('--raw returns the answers whole, with the seller id, marked sensitive and warned; the default never has it', async () => {
    const { out, h } = await runWith({ view: ['strategies'], raw: true }, {});
    assert.equal(out.sensitive, true);
    assert.equal(JSON.stringify(out.result.raw).includes(SELLER), true);
    assert.ok(h.notes.some((n) => /\[RAW\]/.test(n)));
    assert.equal(JSON.stringify({ ...out.result, raw: undefined }).includes(SELLER), false, 'the shaped part of a raw run has none either');
});

test('the command only reads: nothing but GET and the registered gray POST is ever sent, whatever the view', async () => {
    const { h } = await runWith({ view: ['all'] }, {});
    assert.deepEqual([...new Set(h.seen.map((r) => r.method))].sort(), ['GET', 'POST']);
    assert.equal(h.seen.filter((r) => r.method === 'POST').length, 1);
    for (const r of h.seen) assert.equal(/assistant\/(create|update|change)|set_fast_refund/.test(r.path), false, r.path);
});

// ════════ counter-examples for what a mutation check found unguarded ════════

test('a reason list that is not a list, an empty strategy list with total 0, a category with only a name, and a field\'s unit only from its own component AND display are all held to', () => {
    assert.throws(() => strategyOf({ ...STRATEGIES[0], returnReasonList: 'x' }), mismatch);
    assert.throws(() => strategyOf({ ...STRATEGIES[0], returnReasonList: {} }), mismatch);
    assert.deepEqual(strategiesOf({ success: true, errorCode: 0, assiatantStrategyList: [], total: 0 }), { total: 0, rows: [], hidden: ['sellerId'] }, 'an empty list with a total of 0 is a real empty list');
    assert.throws(() => templatesOf({ assiatant_template_list: [{ ...TEMPLATES[0], category_list: [{ category_name: 'x' }] }] }), mismatch, 'a name without an id');
    assert.throws(() => templatesOf({ assiatant_template_list: [{ ...TEMPLATES[0], category_list: [{ category_id: 'x' }] }] }), mismatch, 'an id without a name');
    assert.equal(unitOfField('x', { 'x-component': 'InputNumber', display: '{{detail.x}}' }), null, 'InputNumber alone is not a count');
    assert.equal(unitOfField('x', { display: '{{detail.x}}次' }), null, 'the suffix alone is not a count');
    assert.deepEqual(unitOfField('x', { 'x-component': 'InputNumber', display: '{{detail.x}}次' }), { unit: 'count', shownAs: 'times' });
});

test('a form container is walked whether or not it has a component, as long as it is a void or has none; a leaf with properties of its own is a field', () => {
    const cfg = (props) => templateOf({ ...TEMPLATES[0], template_config_model_pc: formText(props) });
    const grid = cfg({ grid: { type: 'void', 'x-component': 'FormGrid', properties: { a: { type: 'number', title: 'A', 'x-component': 'InputNumberFen' } } } });
    assert.deepEqual(templateFields(grid).fields.map((f) => [f.field, f.unit]), [['a', 'fen']], 'a void container WITH a component is walked');
    const plain = cfg({ box: { type: 'object', properties: { b: { type: 'number', title: 'B', 'x-component': 'InputNumber', display: '{{detail.b}}次' } } } });
    assert.deepEqual(templateFields(plain).fields.map((f) => [f.field, f.unit]), [['b', 'count']], 'a container with no component is walked');
    const leaf = cfg({ c: { type: 'object', title: 'C', 'x-component': 'ObjectField', properties: { inner: { type: 'string', 'x-component': 'Input' } } } });
    assert.deepEqual(templateFields(leaf).fields.map((f) => f.field), ['c'], 'a typed object with its own component is a field, its children are not hoisted');
});

test('settingsOf days keep four decimals; a strategy with no reason list against a template with one (or the other way) is no difference — and the template\'s reasons are never assumed', () => {
    const t = templateOf(TEMPLATES[0]);
    const s = strategyOf({ ...STRATEGIES[0], signedTimeCondition: 100000 });
    const f = settingsOf(s, t).settings.find((x) => x.field === 'signedTimeCondition');
    assert.deepEqual([f.hours, f.days], [27.78, 1.1574]);
    const ts = templatesOf({ assiatant_template_list: TEMPLATES });
    const noReasons = strategyOf({ ...STRATEGIES[0], returnReasonList: undefined });
    assert.deepEqual(strategyVsTemplate(noReasons, ts).differences, []);
    const noTemplateReasons = templatesOf({ assiatant_template_list: [{ ...TEMPLATES[0], return_reason_list: undefined }] });
    assert.deepEqual(strategyVsTemplate(strategyOf(STRATEGIES[0]), noTemplateReasons).differences, []);
});

test('--raw carries every answer that was read, under its own key', async () => {
    const rec = [{ package_id: 'P1', returns_id: 'R1', order_price: 100, return_price: 50 }];
    const { out } = await runWith({ view: ['all'], raw: true }, { records: { 1000001: rec } });
    const raw = out.result.raw;
    assert.deepEqual(Object.keys(raw).sort(), ['details', 'gates', 'records', 'strategies', 'summary', 'templates']);
    assert.equal(raw.summary.totalExecuteOrderCount, 0);
    assert.equal(raw.strategies.length, 1, 'one page');
    assert.equal(raw.strategies[0].assiatantStrategyList.length, 2);
    assert.equal(raw.templates.assiatant_template_list.length, 2);
    assert.deepEqual(Object.keys(raw.details).sort(), ['1000001', '1000002']);
    assert.equal(raw.details['1000001'].assiatant_strategy.strategy_id, 1000001);
    assert.deepEqual(Object.keys(raw.records).sort(), ['1000001', '1000002']);
    assert.equal(raw.records['1000001'][0].assiatant_strategy_execute_record_list.length, 1);
    assert.deepEqual(raw.gates.configs.abnormal_after_sale, 1);
    // without --raw there is no raw key at all
    assert.equal('raw' in (await runWith({ view: ['all'] }, {})).out.result, false);
});

test('a detail that disagrees with its template is a named problem of its own; the summary\'s execute count is compared with the records only when every strategy\'s records were read, and they are summed', async () => {
    const a = await runWith({ view: ['detail'], strategy: ['1000001'] }, { detail: (s) => detailOf({ ...s, actionType: 9 }) });
    assert.ok(a.out.result.problems.some((p) => /strategy 1000001 \(detail\) against its template: actionType/.test(p)), a.out.result.problems.join('|'));
    assert.deepEqual(a.out.result.details[0].agreement.withTemplate.map((d) => d.split(':')[0]), ['actionType']);
    const rows = (n) => Array.from({ length: n }, (_, i) => ({ package_id: `P${i}`, returns_id: `R${i}`, order_price: 100, return_price: 50 }));
    const both = await runWith({ view: ['summary', 'records'] }, { records: { 1000001: rows(3), 1000002: rows(2) } });
    assert.deepEqual([both.out.result.comparison.recordsTotalAcrossStrategies, both.out.result.comparison.executedOrdersInSummary], [5, 0]);
    const one = await runWith({ view: ['summary', 'records'], strategy: ['1000002'] }, { records: { 1000001: rows(3), 1000002: rows(2) } });
    assert.equal(one.out.result.comparison.recordsTotalAcrossStrategies, null, 'one of two strategies was read: the sum is not the account\'s');
});

test('verifying a --strategy id reads the strategy list up to 50 pages and no further; a strategy beyond that is NOT_FOUND and says how much was read', async () => {
    const many = Array.from({ length: 505 }, (_, i) => strategy(3000000 + i, i % 2 ? 1 : 3));
    const inside = await runWith({ view: ['detail'], strategy: ['3000499'], 'page-size': '10' }, { strategies: many });
    assert.deepEqual(inside.out.result.details.map((d) => d.strategyId), [3000499]);
    assert.equal(inside.h.seen.filter((r) => /query_assistant_strategy/.test(r.path)).length, 50);
    const h = await failsWith({ view: ['detail'], strategy: ['3000500'], 'page-size': '10' }, { strategies: many }, (e) => e.code === 'NOT_FOUND' && /read 500 of 505/.test(e.hint));
    assert.equal(h.seen.filter((r) => /query_assistant_strategy/.test(r.path)).length, 50);
});
