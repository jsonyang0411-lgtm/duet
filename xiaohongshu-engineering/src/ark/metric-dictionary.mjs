// 数据中心 指标注释 (the 指标注释 tab of /app-datacenter/help-center and the notes the pages show beside a metric): the platform's dictionary of metrics — title, the modules it belongs to and
// its definition text (explainText). Request builders, answer checks, the link from a block's metric key to the ids the page code declares for it. Pure. READ ONLY.
//
// Requests as captured 2026-09-29 (the help-center page and the overview page; X-S-Common x3 datacenterark):
//
//   GET business_data/metric_dictionary/datamodules                                → data {modules: [{key, name, childModules: [{key, name}]}]}   (11 modules)
//   GET business_data/metric_dictionary/search?metricDictionary={"title":"","modules":[],"online":true}&page=1&size=10
//                                                                                   → data {count, metrics: [{metricId, title, modules: [{moduleFirst, moduleSecond}], explainText,
//                                                                                                             online, systemPlatform, helpfulCollect}]}          (count 322)
//   GET business_data/metric_dictionary/batchsearch?ids=[20,37,19,14]               → data {metrics: [...]}    (the overview page asks for the ids of the cards it shows)
//
// `explainText` is the platform's own definition and it carries the caliber: which time a metric counts by ("统计时间（订单支付时间）内…"), whether refunds are taken out ("未剔除成功退款金额"),
// how far back a refund is followed ("最长追踪90天"). It is passed on as written, never summarised. `helpfulCollect` is the signed-in user's own "helpful" mark: not in the default output.
//
// The page code declares a numeric metricId beside each metric it shows (tools/extract-metrics.mjs → reference/datacenter-metrics.json); a KEY is declared with several ids across pages
// (payGmv: 20 on 18 declarations, 220 on 2, …, and a "carrier" metric with the same key elsewhere) — so a key is linked to ids WITH the counts, and which id is the block's own is not decided here.

import { XhsError, usageError } from '../errors.mjs';
import { metricReference } from './datacenter-semantics.mjs';

export const DICT_PATHS = Object.freeze({
    modules: 'edith:/business_data/metric_dictionary/datamodules',
    search: 'edith:/business_data/metric_dictionary/search',
    batch: 'edith:/business_data/metric_dictionary/batchsearch',
});
/** The page asks for at most this many ids at once (the overview page: 10). */
export const BATCH_SIZE = 10;

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** `--module 交易数据/成交分析` → {moduleFirst, moduleSecond} (the page sends moduleSecond "" for the whole first-level module). */
export function parseModule(text) {
    if (text === undefined) return null;
    const [first, second = '', ...rest] = String(text).split('/');
    if (first.trim() === '' || rest.length) throw usageError(`--module is <module> or <module>/<sub-module> (got "${text}")`);
    return { moduleFirst: first.trim(), moduleSecond: second.trim() };
}

/** The search query, in the page's order and JSON key order. */
export function searchQuery({ title = '', module = null, page = 1, size = 10 }) {
    return { metricDictionary: JSON.stringify({ title, modules: module ? [{ moduleFirst: module.moduleFirst, moduleSecond: module.moduleSecond }] : [], online: true }), page, size };
}

/** The batch query: `ids=[20,37]` (a JSON list, no spaces, as the page sends it). */
export function batchQuery(ids) {
    for (const id of ids) if (!Number.isInteger(id) || id < 0) throw usageError(`a metric id is a non-negative integer (got ${id})`);
    if (ids.length === 0 || ids.length > BATCH_SIZE) throw usageError(`ask for 1–${BATCH_SIZE} metric ids at a time`);
    return { ids: JSON.stringify(ids) };
}

/** `--id 20,37` → [20, 37]. */
export function parseIds(text) {
    const ids = String(text).split(',').map((s) => s.trim()).filter(Boolean);
    if (ids.length === 0 || ids.some((s) => !/^\d+$/.test(s))) throw usageError(`--id is a comma-separated list of metric ids (got "${text}")`);
    return [...new Set(ids.map(Number))];
}

/** The module tree of an answer, checked. */
export function moduleTree(data) {
    if (!isObject(data) || !Array.isArray(data.modules)) throw changed('the module list has no "modules" list');
    return data.modules.map((m) => {
        if (!isObject(m) || typeof m.name !== 'string') throw changed('a module has no name');
        return { name: m.name, key: typeof m.key === 'string' ? m.key : m.name, children: (Array.isArray(m.childModules) ? m.childModules : []).map((c) => (isObject(c) && typeof c.name === 'string' ? c.name : (() => { throw changed(`module ${m.name} has a child without a name`); })())) };
    });
}

/** Is `module` in the tree? A first-level name, and a second-level name when one is given. */
export function moduleInTree(tree, module) {
    const first = tree.find((m) => m.name === module.moduleFirst);
    if (!first) return false;
    return module.moduleSecond === '' || first.children.includes(module.moduleSecond);
}

/** One dictionary entry, checked and projected. `full` keeps the user's own mark too. */
export function metricEntry(m, { full = false } = {}) {
    if (!isObject(m)) throw changed('a dictionary entry is not an object');
    if (!Number.isInteger(m.metricId)) throw changed(`a dictionary entry has no integer metricId (got ${JSON.stringify(m.metricId)})`);
    if (typeof m.title !== 'string') throw changed(`metric ${m.metricId} has no title`);
    if (typeof m.explainText !== 'string') throw changed(`metric ${m.metricId} has no explainText`);
    if (!Array.isArray(m.modules)) throw changed(`metric ${m.metricId} has no modules list`);
    const modules = m.modules.map((x) => {
        if (!isObject(x) || typeof x.moduleFirst !== 'string' || typeof x.moduleSecond !== 'string') throw changed(`metric ${m.metricId} has a module without moduleFirst / moduleSecond`);
        return x.moduleSecond === '' ? x.moduleFirst : `${x.moduleFirst}/${x.moduleSecond}`;
    });
    return { metricId: m.metricId, title: m.title, modules, explainText: m.explainText, online: m.online === true, platform: typeof m.systemPlatform === 'string' ? m.systemPlatform : null, ...(full ? { helpfulCollect: m.helpfulCollect === true } : {}) };
}

/** A search answer: the entries and the count. */
export function searchPage(data, opts) {
    if (!isObject(data)) throw changed('the dictionary search answered without a data object');
    if (!Number.isInteger(data.count) || data.count < 0) throw changed(`the dictionary search has no numeric "count" (got ${JSON.stringify(data.count)})`);
    if (!Array.isArray(data.metrics)) throw changed('the dictionary search has no "metrics" list; a missing list is not an empty result');
    return { count: data.count, metrics: data.metrics.map((m) => metricEntry(m, opts)) };
}

/** A batch answer against the ids asked: each id once; an id the platform left out is reported (not an error: the dictionary has no entry for it). */
export function batchPage(data, ids, opts) {
    if (!isObject(data) || !Array.isArray(data.metrics)) throw changed('the batch search has no "metrics" list; a missing list is not an empty result');
    const entries = data.metrics.map((m) => metricEntry(m, opts));
    const seen = new Map();
    for (const e of entries) {
        if (!ids.includes(e.metricId)) throw changed(`the batch search returned metric ${e.metricId}, which was not asked for`);
        if (seen.has(e.metricId)) throw changed(`the batch search returned metric ${e.metricId} twice`);
        seen.set(e.metricId, e);
    }
    return { entries: ids.filter((id) => seen.has(id)).map((id) => seen.get(id)), missing: ids.filter((id) => !seen.has(id)) };
}

/** The ids the page code declares for a metric key, most declared first, with how many declarations each has; 0 is "no id" in the page code and is left out. */
export function declaredIds(key, ref = metricReference()) {
    const m = ref.metrics?.[key];
    if (!m) return null;
    const ids = Object.entries(m.metricIds ?? {}).map(([id, n]) => ({ metricId: Number(id), declarations: n })).filter((x) => x.metricId !== 0).sort((a, b) => b.declarations - a.declarations || a.metricId - b.metricId);
    const names = Object.entries(m.names ?? {}).map(([name, n]) => ({ name, declarations: n })).sort((a, b) => b.declarations - a.declarations);
    return { key, ids, names };
}
