// 售后助手 (the after-sales ASSISTANT, /app-order/auto/aftersale of frontend fulfillmentaftersaleark): the seller's automatic-handling strategies — what they are, what the platform's
// templates allow, what they did. Request builders, answer parsers, cross-checks. Pure — no browser, no network. Read only: creating, updating, switching on or off and deleting a
// strategy (POST after-sales/assistant/create | update | change) are writes — one enabled strategy refunds automatically — and are neither built nor registered.
//
// Requests as read live on 2026-10-13 (the guarded probe; the assistant pages were not captured, the requests are the page code's — fulfillmentaftersaleark chunks 970 (the store,
// `getAssistanceStrategies` / `getAssistanceTemplate` / `getAssistanceMetrics` / `getTemplateStrategyByTypeAndId`), 488 (`StrategyExecuteInfoDrawer`) and the API table of index):
//
//   GET assistant/execute_summary                                          → data {waitingHandleAfterSalesCount, willOverdueAfterSalesCount, totalExecutePrice, totalExecuteOrderCount, reduceCustomerExpenses}
//                                                                            (page: transform:false — camelCase as sent)
//   GET assistant/query_assistant_strategy?page_no&page_size               → data {success, errorCode, assiatantStrategyList: [rows], total}         (camelCase as sent)
//   GET assistant/template                                                 → data {assiatant_template_list: [templates]}                              (snake_case as sent)
//   GET after-sales/assistant/assistant_strategy_detail/<id>?strategy_id   → data {success, error_code, assiatant_strategy: {…}}                       (snake_case)
//   GET after_sale/assistant/execute_record?strategy_id&page_no&page_size  → data {assiatant_strategy_execute_record_list: [rows], total}             (snake_case; `after_sale`,
//                                                                            underscore, unlike every other path of this app)
//
// What the platform does that a caller must know:
//   * "assiatant" is the PLATFORM's spelling in the list, the template list, the detail and the record list — it is pinned here, not corrected;
//   * the wire is not one convention: the strategy LIST and the summary are camelCase, the templates, the detail and the records snake_case (the page converts both with
//     `transform:true`, which is why the page code reads camelCase everywhere). Both spellings are accepted for the record rows, which have never been seen (the account has none);
//   * a strategy's own settings are described by its TEMPLATE: each template carries `template_config_model_pc`, a formily form (JSON text) whose fields have a title, a component and a
//     display expression — `InputNumberFen` and `Formatter.formatMoneyFen(...)元` say 分, `detail.signedTimeCondition/3600` says seconds shown as hours. The units of a strategy's
//     numbers are read from there (source: the platform's template config), not guessed; the expression is never evaluated;
//   * checked on the account's two strategies: each strategy's template exists by `type`, and its action type, return type, order status, their names, the template name and the
//     reason list (ids and names, a subset of the template's) are the template's; the list row and the detail agree on every field both carry (2/2);
//   * the summary's execute count and price are 0 on the account and the records of both strategies are empty (total 0), so the row shape of a record is the page code's only;
//   * `status` 1 is "enabled": the page's toggle sends changeStatusType 2 for a strategy whose status is 1 and 1 otherwise (listing pane, chunk 488).
//
// Personal data: a strategy row carries the shop's seller id (`sellerId`): never in the output. The records name orders and returns (platform ids) and amounts; the strategies carry the
// seller's own thresholds — the seller's business data, shown, not stored in the repository.

import { XhsError, usageError } from '../errors.mjs';
import { AFTERSALE_APP } from './aftersales.mjs';

export { AFTERSALE_APP as ASSISTANT_APP };

export const ASSISTANT_PATHS = Object.freeze({
    summary: 'edith:/assistant/execute_summary',
    strategies: 'edith:/assistant/query_assistant_strategy',
    templates: 'edith:/assistant/template',
    records: 'edith:/after_sale/assistant/execute_record',
});
export const detailPath = (id) => `edith:/after-sales/assistant/assistant_strategy_detail/${assertStrategyId(id)}`;

/** The page's page-size choices for both of its tables (10, 15, 20, 30, 50; 15 is its default). The platform's own limit has not been tried. */
export const ASSISTANT_PAGE_SIZES = Object.freeze([10, 15, 20, 30, 50]);
export const ASSISTANT_DEFAULT_PAGE_SIZE = 15;

export const VIEWS = Object.freeze(['summary', 'strategies', 'templates', 'detail', 'records', 'gates']);
/** The default: the three account-level reads that need no strategy id. `all` adds the per-strategy ones and the gray switch. */
export const DEFAULT_VIEWS = Object.freeze(['summary', 'strategies', 'templates']);

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const camel = (k) => k.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
const snake = (k) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
/** A value under either spelling of a key (the wire is camelCase for some assistant answers and snake_case for others). */
const either = (o, k) => (o && Object.hasOwn(o, k) ? o[k] : o && Object.hasOwn(o, snake(k)) ? o[snake(k)] : undefined);

// ═══════════ requests ═══════════

export function assertStrategyId(v, name = '--strategy') {
    const s = String(v ?? '').trim();
    if (!/^[1-9]\d{0,17}$/.test(s)) throw usageError(`${name} takes a strategy id (digits, as "xhs aftersale-assistant --view strategies" lists them); got "${s.slice(0, 24)}"`);
    return s;
}

export function pageSizeOf(opts = {}) {
    const raw = opts['page-size'];
    if (raw === undefined) return ASSISTANT_DEFAULT_PAGE_SIZE;
    const n = Number(String(Array.isArray(raw) ? raw[raw.length - 1] : raw).trim());
    if (!ASSISTANT_PAGE_SIZES.includes(n)) throw usageError(`--page-size must be one of ${ASSISTANT_PAGE_SIZES.join(', ')} (the page's own choices; got "${raw}")`);
    return n;
}

export const strategiesQuery = ({ page, size }) => ({ page_no: page, page_size: size });
/** The detail's query as the page sends it: the id is in the path and `{strategyId: Number(id)}` in the params. */
export const detailQuery = (id) => ({ strategy_id: Number(assertStrategyId(id)) });
export const recordsQuery = (id, { page, size }) => ({ strategy_id: Number(assertStrategyId(id)), page_no: page, page_size: size });

/** The views of --view: a comma list of the names above, or "all". */
export function viewsOf(opts = {}) {
    if (opts.view === undefined) return [...DEFAULT_VIEWS];
    const names = [].concat(opts.view).flatMap((v) => String(v).split(/[,\s]+/)).filter(Boolean);
    if (names.length === 0) throw usageError(`--view takes ${VIEWS.join(', ')} or all`);
    if (names.includes('all')) return [...VIEWS];
    for (const n of names) if (!VIEWS.includes(n)) throw usageError(`--view ${n} is not one of ${VIEWS.join(', ')} or all`);
    return VIEWS.filter((v) => names.includes(v));
}

/** The strategy ids of --strategy (repeatable, comma separated), or null. */
export function strategyIdsOf(opts = {}) {
    if (opts.strategy === undefined) return null;
    const ids = [...new Set([].concat(opts.strategy).flatMap((v) => String(v).split(/[,\s]+/)).filter(Boolean).map((v) => assertStrategyId(v)))];
    if (ids.length === 0) throw usageError('--strategy takes at least one strategy id');
    return ids;
}

// ═══════════ the summary ═══════════

const SUMMARY_COUNTS = ['waitingHandleAfterSalesCount', 'willOverdueAfterSalesCount', 'totalExecuteOrderCount'];

/**
 * The page's four figures (待处理售后单, 即将逾期, 累计执行订单, 累计执行金额) and the text the platform gives for the saved cost. Every figure must be a number — a missing one is
 * a changed answer, not 0. The amount is 分 (the page prints `totalExecutePrice / 100`: source the page code; it is 0 on the account, so the unit has no second source).
 */
export function summaryOf(data, name = 'the assistant summary') {
    if (!isObject(data)) throw changed(`${name} answered without a data object; nothing was returned`);
    for (const k of [...SUMMARY_COUNTS, 'totalExecutePrice']) if (!finite(data[k])) throw changed(`${name} has no numeric ${k}; a missing figure is not 0`);
    if (data.reduceCustomerExpenses !== undefined && typeof data.reduceCustomerExpenses !== 'string') throw changed(`${name}: reduceCustomerExpenses is not text`);
    const known = [...SUMMARY_COUNTS, 'totalExecutePrice', 'reduceCustomerExpenses'];
    return {
        waitingHandleAfterSales: data.waitingHandleAfterSalesCount,
        willOverdueAfterSales: data.willOverdueAfterSalesCount,
        totalExecuteOrders: data.totalExecuteOrderCount,
        totalExecutePrice: { fen: data.totalExecutePrice, yuan: Number((data.totalExecutePrice / 100).toFixed(2)) },
        reduceCustomerExpenses: data.reduceCustomerExpenses ?? null,
        otherKeys: Object.keys(data).filter((k) => !known.includes(k)).sort(),
    };
}

// ═══════════ the strategies ═══════════

/** The strategy's fields that are shown, with the type each must have when it is there (checked on both the list row and the detail). */
const STRATEGY_TYPES = Object.freeze({
    strategyId: 'number', strategyName: 'string', status: 'number', type: 'number', strategyTemplateName: 'string', actionType: 'number', actionTypeName: 'string',
    returnType: 'number', returnTypeName: 'string', orderStatus: 'number', orderStatusName: 'string', priority: 'number', canEdit: 'boolean', version: 'number',
    paidTimeCondition: 'number', signedTimeCondition: 'number', workTimeStartCondition: 'number', workTimeEndCondition: 'number',
    singleApplyPriceLimit: 'number', singleDayPriceLimit: 'number', singleDayInterceptLimit: 'number', signAutoReceiveNHour: 'number', filterAbnormalAfterSaleOrder: 'boolean',
    assistantTemplateTypeDesc: 'string', assistantTemplateTypeAppDesc: 'string',
});
const STRATEGY_REQUIRED = Object.freeze(['strategyId', 'strategyName', 'status', 'type']);
/** Identifiers of the shop: not in the output. */
const STRATEGY_HIDDEN = Object.freeze(['sellerId']);

const typeOk = (v, t) => (t === 'number' ? finite(v) : t === 'string' ? typeof v === 'string' : typeof v === 'boolean');

/** A reason list (the platform's own dictionary entries: {reasonId, reasonName}, either spelling) → [{reasonId, reasonName}], ids unique. */
function reasonsOf(list, what) {
    if (!Array.isArray(list)) throw changed(`${what}: the reason list is not a list`);
    const seen = new Set();
    return list.map((r, i) => {
        const id = either(r, 'reasonId');
        const nm = either(r, 'reasonName');
        if (!isObject(r) || !finite(id) || typeof nm !== 'string') throw changed(`${what}: reason ${i + 1} has no numeric reasonId and a reasonName`);
        if (seen.has(id)) throw changed(`${what}: reason ${id} is listed twice`);
        seen.add(id);
        return { reasonId: id, reasonName: nm };
    });
}

/**
 * One strategy (a list row or the detail's `assiatant_strategy`), normalised to camelCase: required keys present and typed, each other known key typed when present, the shop's
 * ids dropped, unknown keys named. `where` says which answer it is for the messages.
 */
export function strategyOf(raw, where = 'the strategy') {
    if (!isObject(raw)) throw changed(`${where} is not an object`);
    const o = {};
    for (const [k, v] of Object.entries(raw)) o[camel(k)] = v;
    for (const k of STRATEGY_REQUIRED) if (o[k] === undefined || !typeOk(o[k], STRATEGY_TYPES[k])) throw changed(`${where} has no ${STRATEGY_TYPES[k]} ${k}`);
    if (o.strategyName === '') throw changed(`${where} has an empty strategyName`);
    const out = {};
    for (const [k, t] of Object.entries(STRATEGY_TYPES)) {
        if (o[k] === undefined) continue;
        if (!typeOk(o[k], t)) throw changed(`${where}: ${k} is not a ${t} (${JSON.stringify(o[k])})`);
        out[k] = o[k];
    }
    if (o.returnReasonList !== undefined) out.returnReasons = reasonsOf(o.returnReasonList, where);
    out.enabled = o.status === 1;
    const known = new Set([...Object.keys(STRATEGY_TYPES), ...STRATEGY_HIDDEN, 'returnReasonList']);
    out.otherKeys = Object.keys(o).filter((k) => !known.has(k)).sort();
    return out;
}

/** The strategy list's answer → { total, rows }: success true and errorCode 0 inside (both seen), the list and the total present, strategy ids unique. */
export function strategiesOf(data, name = 'the strategy list') {
    if (!isObject(data)) throw changed(`${name} answered without a data object; nothing was returned`);
    if (data.success !== true || data.errorCode !== 0) throw changed(`${name}: the inner answer is not success true / errorCode 0 (success ${JSON.stringify(data.success)}, errorCode ${JSON.stringify(data.errorCode)})`);
    if (!Array.isArray(data.assiatantStrategyList)) throw changed(`${name} answer has no assiatantStrategyList (the platform's spelling); a missing list is not "no strategies"`);
    if (!finite(data.total) || data.total < 0) throw changed(`${name} answer has no numeric total; a missing total is not 0`);
    const rows = data.assiatantStrategyList.map((r, i) => strategyOf(r, `${name} row ${i + 1}`));
    const ids = new Set();
    for (const r of rows) {
        if (ids.has(r.strategyId)) throw changed(`${name}: strategy ${r.strategyId} is listed twice on one page`);
        ids.add(r.strategyId);
    }
    return { total: data.total, rows, hidden: STRATEGY_HIDDEN };
}

/** The detail's answer → the strategy, for the id that was asked (the answer names it): success true and error_code 0 inside, `assiatant_strategy` an object. */
export function strategyDetailOf(data, id, name = 'the strategy detail') {
    if (!isObject(data)) throw changed(`${name} answered without a data object; nothing was returned`);
    if (data.success !== true || data.error_code !== 0) throw changed(`${name}: the inner answer is not success true / error_code 0 (success ${JSON.stringify(data.success)}, error_code ${JSON.stringify(data.error_code)})`);
    if (!isObject(data.assiatant_strategy)) throw changed(`${name} answer has no assiatant_strategy object (the platform's spelling); a missing detail is not an empty one`);
    const s = strategyOf(data.assiatant_strategy, name);
    if (String(s.strategyId) !== String(id)) throw changed(`${name} is for strategy ${s.strategyId}, not ${id}; the platform did not answer the strategy that was asked`);
    return s;
}

// ═══════════ the templates ═══════════

const TEMPLATE_TYPES = Object.freeze({
    type: 'number', name: 'string', desc: 'string', appDesc: 'string', actionType: 'number', actionTypeName: 'string', returnType: 'number', returnTypeName: 'string',
    returnTypeNameV2: 'string', orderStatus: 'number', orderStatusName: 'string', sortId: 'number', appSortId: 'number', sellerQuantity: 'number', hotTag: 'boolean',
    reduceExpenses: 'string', strategyTopTips: 'string', agreementText: 'string', logisticAutoReturnsNodeName: 'string',
});
const TEMPLATE_REQUIRED = Object.freeze(['type', 'name', 'actionType', 'returnType', 'orderStatus']);
/** Large UI configuration texts: their size is reported, the text only with --raw. */
const TEMPLATE_CONFIG_KEYS = Object.freeze(['templateConfigModelPc', 'templateConfigModelApp']);

/**
 * The unit of a template field, read from the platform's own config (never evaluated): the component and the display expression of the field. → { unit, shownAs } or null.
 *   InputNumberFen / formatMoneyFen          → 分 (shown as 元)
 *   <name>/86400 or <name>/3600 in display   → seconds (shown as days / hours)
 *   the work period's "N:00 - M:00" display  → hour of day
 *   InputNumber with the suffix 次           → count
 *   a name ending in NHour                   → hours
 */
export function unitOfField(name, prop) {
    const display = typeof prop.display === 'string' ? prop.display : '';
    const component = typeof prop['x-component'] === 'string' ? prop['x-component'] : '';
    if (component === 'InputNumberFen' || /formatMoneyFen/.test(display)) return { unit: 'fen', shownAs: 'yuan' };
    const escaped = String(name).replace(/[.*+?^${}()|[\]\\]/g, (c) => `\\${c}`);            // the name is the platform's: no regex meaning
    const div = new RegExp(`${escaped}\\s*/\\s*(86400|3600)`).exec(display);
    if (div) return { unit: 'seconds', shownAs: div[1] === '86400' ? 'days' : 'hours' };
    if (/^\{\{\s*detail\.\w+\s*\}\}:00\s*-\s*\{\{\s*detail\.\w+\s*\}\}:00$/.test(display)) return { unit: 'hour-of-day', shownAs: 'hour' };
    if (/NHour$/.test(name)) return { unit: 'hours', shownAs: 'hours' };
    if (component === 'InputNumber' && /\}\}次$/.test(display)) return { unit: 'count', shownAs: 'times' };
    return null;
}

/** A template's form fields from its config text: [{field, title, component, display, unit, shownAs}]. A config that is not JSON or has no form is reported, not thrown. */
export function templateFields(template) {
    const text = template.templateConfigModelPc;
    if (typeof text !== 'string') return { fields: [], problem: 'the template has no template_config_model_pc text' };
    let cfg;
    try { cfg = JSON.parse(text); } catch { return { fields: [], problem: 'template_config_model_pc is not JSON' }; }
    const props = cfg?.data?.properties;
    if (!isObject(props)) return { fields: [], problem: 'the template config has no form properties' };
    const fields = [];
    const walk = (o) => {
        for (const [key, p] of Object.entries(o)) {
            if (!isObject(p)) continue;
            if (isObject(p.properties) && (p.type === 'void' || p['x-component'] === undefined)) { walk(p.properties); continue; }
            const names = /^\[(.+)\]$/.test(key) ? key.slice(1, -1).split(',').map((s) => s.trim()) : [key];
            for (const n of names) {
                const u = unitOfField(n, p);
                fields.push({ field: n, title: typeof p.title === 'string' ? p.title : null, component: typeof p['x-component'] === 'string' ? p['x-component'] : null, display: typeof p.display === 'string' ? p.display : null, unit: u?.unit ?? null, shownAs: u?.shownAs ?? null });
            }
        }
    };
    walk(props);
    return { fields, problem: null };
}

/** The categories a template excludes: [{categoryId, categoryName}] (the platform's dictionary entries), either spelling. */
function categoriesOf(list, where) {
    if (!Array.isArray(list)) throw changed(`${where}: category_list is not a list`);
    return list.map((c, i) => {
        const id = either(c, 'categoryId');
        const nm = either(c, 'categoryName');
        if (!isObject(c) || typeof id !== 'string' || typeof nm !== 'string') throw changed(`${where}: category ${i + 1} has no categoryId and a categoryName`);
        return { categoryId: id, categoryName: nm };
    });
}

/**
 * One template, normalised to camelCase (the wire mixes snake_case with a few camelCase keys), required keys present and typed, other known keys typed when present, the two
 * config texts replaced by their sizes (the text kept under templateConfigModelPc for the units; templateView drops it).
 */
export function templateOf(raw, i = 0, name = 'the template list') {
    const where = `${name} entry ${i + 1}`;
    if (!isObject(raw)) throw changed(`${where} is not an object`);
    const o = {};
    for (const [k, v] of Object.entries(raw)) o[camel(k)] = v;
    for (const k of TEMPLATE_REQUIRED) if (o[k] === undefined || !typeOk(o[k], TEMPLATE_TYPES[k])) throw changed(`${where} has no ${TEMPLATE_TYPES[k]} ${k}`);
    const out = {};
    for (const [k, t] of Object.entries(TEMPLATE_TYPES)) {
        if (o[k] === undefined) continue;
        if (!typeOk(o[k], t)) throw changed(`${where}: ${k} is not a ${t} (${JSON.stringify(o[k])})`);
        out[k] = o[k];
    }
    if (o.returnReasonList !== undefined) out.returnReasons = reasonsOf(o.returnReasonList, where);
    if (o.categoryList !== undefined) out.excludedCategories = categoriesOf(o.categoryList, where);
    for (const k of TEMPLATE_CONFIG_KEYS) {
        if (o[k] === undefined) continue;
        if (typeof o[k] !== 'string') throw changed(`${where}: ${k} is not text`);
        out[`${k}Bytes`] = o[k].length;
    }
    out.templateConfigModelPc = o.templateConfigModelPc;
    const known = new Set([...Object.keys(TEMPLATE_TYPES), ...TEMPLATE_CONFIG_KEYS, 'returnReasonList', 'categoryList']);
    out.otherKeys = Object.keys(o).filter((k) => !known.has(k)).sort();
    return out;
}

/** The template list's answer → [templates], types unique; `assiatant_template_list` required (the platform's spelling). */
export function templatesOf(data, name = 'the template list') {
    if (!isObject(data)) throw changed(`${name} answered without a data object; nothing was returned`);
    if (!Array.isArray(data.assiatant_template_list)) throw changed(`${name} answer has no assiatant_template_list (the platform's spelling); a missing list is not "no templates"`);
    const rows = data.assiatant_template_list.map((r, i) => templateOf(r, i, name));
    const seen = new Set();
    for (const t of rows) {
        if (seen.has(t.type)) throw changed(`${name}: template type ${t.type} is listed twice`);
        seen.add(t.type);
    }
    return rows;
}

/** A template for output: without the config texts, with the form fields (title, component, unit) the config describes. */
export function templateView(t) {
    const { templateConfigModelPc, ...rest } = t;
    const cfg = templateFields(t);
    return { ...rest, form: cfg.fields, formProblem: cfg.problem };
}

// ═══════════ strategy against template: the settings with their units, and the agreement ═══════════

/**
 * The strategy's settings in the units its template's own config states: for every form field of the template that the strategy has, the value, its unit and the value in the shown
 * unit (分 → 元, seconds → hours or days). A field with no unit rule stays as it is, with `unit: null`. Fields of the strategy the template does not describe go to `other`.
 */
export function settingsOf(strategy, template) {
    if (!template) return { settings: [], other: {}, source: null };
    const { fields } = templateFields(template);
    const skip = new Set(['strategyName', 'returnReasonList']);
    const settings = [];
    const used = new Set();
    for (const f of fields) {
        if (skip.has(f.field) || strategy[f.field] === undefined) continue;
        used.add(f.field);
        const v = strategy[f.field];
        const s = { field: f.field, title: f.title, value: v, unit: f.unit };
        if (f.unit === 'fen' && finite(v)) s.yuan = Number((v / 100).toFixed(2));
        if (f.unit === 'seconds' && finite(v)) { s.hours = Number((v / 3600).toFixed(2)); s.days = Number((v / 86400).toFixed(4)); s.shownAs = f.shownAs; }
        if (f.unit === 'hour-of-day') s.hourOfDay = v;
        settings.push(s);
    }
    const labelled = ['strategyId', 'strategyName', 'status', 'type', 'strategyTemplateName', 'actionType', 'actionTypeName', 'returnType', 'returnTypeName', 'orderStatus', 'orderStatusName',
        'priority', 'canEdit', 'version', 'assistantTemplateTypeDesc', 'assistantTemplateTypeAppDesc', 'enabled', 'returnReasons', 'otherKeys'];
    const other = Object.fromEntries(Object.entries(strategy).filter(([k]) => !used.has(k) && !labelled.includes(k)));
    return { settings, other, source: 'the template config (template_config_model_pc): component and display expression of each field' };
}

/**
 * What a strategy must agree with in its template, as seen on the account's two strategies (2/2): the template exists by `type`; action type, return type and order status are
 * the template's; their names, the template name and the descriptions are the template's; the reasons are a subset of the template's reasons with the same names.
 * → { template: <the template or null>, differences: [text] }. A difference is reported, not thrown: a template may have changed since the strategy was saved.
 */
export function strategyVsTemplate(strategy, templates) {
    const t = templates.find((x) => x.type === strategy.type) ?? null;
    if (!t) return { template: null, differences: [`no template of type ${strategy.type} among the ${templates.length} the platform lists`] };
    const d = [];
    const eq = (a, b, what) => { if (a !== undefined && b !== undefined && a !== b) d.push(`${what}: strategy ${JSON.stringify(a)}, template ${JSON.stringify(b)}`); };
    eq(strategy.actionType, t.actionType, 'actionType');
    eq(strategy.returnType, t.returnType, 'returnType');
    eq(strategy.orderStatus, t.orderStatus, 'orderStatus');
    eq(strategy.actionTypeName, t.actionTypeName, 'actionTypeName');
    eq(strategy.orderStatusName, t.orderStatusName, 'orderStatusName');
    if (strategy.returnTypeName !== undefined && ![t.returnTypeName, t.returnTypeNameV2].includes(strategy.returnTypeName)) d.push(`returnTypeName: strategy ${JSON.stringify(strategy.returnTypeName)}, template ${JSON.stringify(t.returnTypeName)} / ${JSON.stringify(t.returnTypeNameV2)}`);
    eq(strategy.strategyTemplateName, t.name, 'strategyTemplateName (template name)');
    eq(strategy.assistantTemplateTypeDesc, t.desc, 'assistantTemplateTypeDesc (template desc)');
    eq(strategy.assistantTemplateTypeAppDesc, t.appDesc, 'assistantTemplateTypeAppDesc (template app_desc)');
    if (strategy.returnReasons && t.returnReasons) {
        const names = new Map(t.returnReasons.map((r) => [r.reasonId, r.reasonName]));
        for (const r of strategy.returnReasons) {
            if (!names.has(r.reasonId)) d.push(`reason ${r.reasonId} is not among the template's reasons`);
            else if (names.get(r.reasonId) !== r.reasonName) d.push(`reason ${r.reasonId}: strategy ${JSON.stringify(r.reasonName)}, template ${JSON.stringify(names.get(r.reasonId))}`);
        }
    }
    return { template: t, differences: d };
}

/** The list row and the detail of one strategy must agree on every field both carry (checked 2/2); the keys only one has are listed. */
export function rowVsDetail(row, detail) {
    const differing = [];
    const onlyInRow = [];
    const onlyInDetail = [];
    const skip = new Set(['otherKeys', 'enabled']);
    for (const k of new Set([...Object.keys(row), ...Object.keys(detail)])) {
        if (skip.has(k)) continue;
        if (!(k in detail)) onlyInRow.push(k);
        else if (!(k in row)) onlyInDetail.push(k);
        else if (JSON.stringify(row[k]) !== JSON.stringify(detail[k])) differing.push(k);
    }
    return { differing: differing.sort(), onlyInRow: onlyInRow.sort(), onlyInDetail: onlyInDetail.sort() };
}

// ═══════════ the execution records ═══════════

/** The record's fields as the page's table shows them (订单号, 退单号, 售后类型, 售后原因, 正向物流, 订单金额 / 退款金额 in 分, shown /100). */
const RECORD_FIELDS = Object.freeze({ packageId: 'string', returnsId: 'string', returnTypeName: 'string', returnReason: 'string', orderStatusName: 'string', orderPrice: 'number', returnPrice: 'number' });

/**
 * The records answer → { total, rows }. Both keys required (the platform's spelling `assiatant_strategy_execute_record_list`); `total` a number and not below the rows. A row is an
 * object; the fields the page shows are typed when present under either spelling; others are named. No row has ever been seen (both strategies have none): the row shape is the
 * page code's — `orderPrice` and `returnPrice` are 分 because the page prints them /100.
 */
export function recordsOf(data, name = 'the execution records') {
    if (!isObject(data)) throw changed(`${name} answered without a data object; nothing was returned`);
    if (!Array.isArray(data.assiatant_strategy_execute_record_list)) throw changed(`${name} answer has no assiatant_strategy_execute_record_list (the platform's spelling); a missing list is not "no records"`);
    if (!finite(data.total) || data.total < 0) throw changed(`${name} answer has no numeric total; a missing total is not 0`);
    const rows = data.assiatant_strategy_execute_record_list.map((r, i) => {
        if (!isObject(r)) throw changed(`${name} row ${i + 1} is not an object`);
        const out = {};
        for (const [k, t] of Object.entries(RECORD_FIELDS)) {
            const v = either(r, k);
            if (v === undefined) continue;
            if (!typeOk(v, t)) throw changed(`${name} row ${i + 1}: ${k} is not a ${t}`);
            out[k] = v;
        }
        if (out.orderPrice !== undefined) out.orderPriceYuan = Number((out.orderPrice / 100).toFixed(2));
        if (out.returnPrice !== undefined) out.returnPriceYuan = Number((out.returnPrice / 100).toFixed(2));
        const known = new Set(Object.keys(RECORD_FIELDS).flatMap((k) => [k, snake(k)]));
        out.otherKeys = Object.keys(r).filter((k) => !known.has(k)).sort();
        return out;
    });
    if (rows.length > data.total) throw changed(`${name}: ${rows.length} rows on one page but a total of ${data.total}`);
    return { total: data.total, rows };
}

export const ASSISTANT_UNITS = Object.freeze({
    money: '分 for totalExecutePrice, the two PriceLimit settings and the records\' orderPrice / returnPrice — read from the platform\'s template config (InputNumberFen, formatMoneyFen→元) and the page\'s /100; yuan is shown next to each',
    time: 'signedTimeCondition and paidTimeCondition are seconds (the template config shows them /3600 as hours or /86400 as days); workTimeStartCondition and workTimeEndCondition are hours of the day',
    enabled: 'status 1 is "enabled": the page\'s switch sends changeStatusType 2 for a strategy with status 1 and 1 otherwise (page code, chunk 488)',
    hidden: 'the shop\'s seller id (sellerId) of a strategy is not returned; --raw returns the answers whole',
    records: 'no record has ever been seen (the account\'s strategies have executed nothing): the record row shape is the page code\'s',
});
