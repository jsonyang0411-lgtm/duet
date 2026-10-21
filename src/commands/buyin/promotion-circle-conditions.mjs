// The circle conditions of the 公开分层佣金 create page (推广管理 › 批量新增策略 › 创建策略, the 圈选达人 strategies of the public mode): what a circle's conditions are, how the page turns the
// filter form's values into the `condition_circle_info` of a StrategyCreate body, and what "this circle narrows the creators" means to the page. This file is a helper module: it has no
// `run`, sends nothing and is registered nowhere. Function BY-04.09 (the public create). EVIDENCE GRADE B: all of it is the page's own front-end code, read offline (bundle store,
// 2026-10-20); no filter answer of the strategy scene (GetAuthorSquareFilter with req_scene 10007) has ever been captured, so the models below are built from the page's reading of
// an answer, and an answer that is not that is refused loudly by the reader (promotion-layered-common.mjs readFilterConfig), never read as "no filter".
//
// WHERE THE CONDITIONS COME FROM. The page asks the square API for its filter: type 1 (ContentType All), req_scene 10007 (multi_level_strategy_v2), and keeps data.headers as it is:
// CITE 9124_c283a38c2f.js @5376 GetAuthorSquareFilter({req_scene:o.AuthorSquareReqScene.multi_level_strategy_v2,type:a.ContentType.All})
// CITE smallShop_14614dd942.js @3615562 multi_level_strategy:10006,multi_level_strategy_v2:10007}
// (`buyin author-filters --scene strategy` lists it.) A condition is named by the `field_name` of a filter field.
//
// FROM THE HEADERS TO THE PAGE'S FIELD MODELS (module 328844, export zY): every group { name, header: [fields] } becomes models — an `agg` group of the fields that have children and the
// type agg / ratio / checkbox / bool, an `enum` for one field name (the options with their values as texts, "-1" standing for 不限, `disabled` from the field's `invalid`), a `cascade`
// where a header field has the type cascade; the two sales fields sales_30d_bottom / sales_30d_top are merged into one `range` (their options without "-1"):
// CITE 3763_992ea173f7.js @2389 a=function(n){var r,t,i,o=String(null!==(r=null==n?void 0:n.name)&&void 0!==r?r:""),u=null==n?void 0:n.value,l=null!==(t=null==n?void 0:n.field_name)&&void 0!==t?t:"",a={label:o||"\u4E0D\u9650",value:i=e.Sb.has(l)?String(null!=u?u:""):void 0===u||""===u||"\u5168\u90E8"===u?"-1":String(u),d
// CITE 3763_992ea173f7.js @2821 f=function(n,r){if(r&&e.Sb.has(r))return n;var t,l=n.map(function(n){return"\u4E0D\u9650"===n.label&&"-1"!==n.value?u(o({},n),{value:"-1",unlimitedMeaning:"clear"}):n});return l.some(function(n){return"-1"===n.value})?l:[{label:"\u4E0D\u9650",value:"-1",unlimitedMeaning:"clear"}].concat(fu
// CITE 3763_992ea173f7.js @4038 v=function(n){var r=null!==(i=null==n?void 0:n.name)&&void 0!==i?i:"",t=null!==(o=null==n?void 0:n.field_name)&&void 0!==o?o:"",e=null!==(u=null==n?void 0:n.type)&&void 0!==u?u:"";if(!!r){if("agg"===e){;return{kind:"agg",label:r,items:null!==(s=null==n?void 0:null===(l=n.children)||void 0=
// CITE 3763_992ea173f7.js @4746 s=function(n){var r,t,e,i,l=null!==(t=null==n?void 0:n.name)&&void 0!==t?t:"",s=null!==(e=null==n?void 0:n.header)&&void 0!==e?e:[];if(!l||!s.length)return[];var d=s.map(function(n){var r,t;if((null==n?void 0:null===(r=n.children)||void 0===r?void 0:r.length)&&["agg","ratio","checkbox","bo
// CITE 3763_992ea173f7.js @5800 d=function(n){var r=[],t=new Set;return n.forEach(function(e){if("agg"===e.kind){r.push(u(o({},e),{items:d(e.items).filter(function(n){return"agg"!==n.kind})}));return}if("enum"===e.kind){if(t.has(e.fieldName))return;var i=l[e.fieldName];if(i){var a=n.find(function(n){return"enum"===n.kind
// THE FORM'S VALUES TO `condition_circle_info` (module 513201, export d4): the form's values are keyed by field_name; author_level_new becomes kol_level and main_cate_new becomes category
// (lists of numbers: the texts "-1" and "" are dropped), sales_30d_bottom / sales_30d_top become gmv_bottom / gmv_top (a number, or nothing for "-1" and ""), every other field keeps its
// name and its value as the form holds it. Then the keys the form left unset — kol_level, category, gmv_bottom, gmv_top — are filled with the DEFAULTS the page computes from the
// headers (export yh over models, `d`): every enabled option of author_level_new / main_cate_new, the first bottom and the last top option of the sales range:
// CITE 3763_992ea173f7.js @8342 s=function(n,r){var t={};if(Object.entries(n).forEach(function(n){var r,e=u(n,2),i=e[0],o=e[1];if(void 0!==o){var l=null!==(r=a[i])&&void 0!==r?r:i;if("kol_level"===l||"category"===l){var f=(Array.isArray(o)?o:[o]).filter(function(n){return void 0!==n&&""!==n&&"-1"!==n}).map(function(n){re
// CITE 3763_992ea173f7.js @9319 d=function(n){var r={},t=function(n){if("agg"===n.kind){n.items.forEach(t);return}if("enum"===n.kind){var e=n.options.filter(function(n){return"-1"!==n.value&&!n.disabled}).map(function(n){return n.value});"author_level_new"===n.fieldName?r.kol_level=e:"main_cate_new"===n.fieldName&&(r.cat
// WHAT "NARROWS" MEANS (module 785326, export Es, and `m` beside it): a circle is accepted only when at least one of its conditions says something — a value that is not null, is not (for
// kol_level, category, gmv_bottom, gmv_top) equal to the default, and is a non-empty list, a text other than "" and "-1", or a number that is not NaN. The page's own message is 请选择达人圈选条件:
// CITE 3763_992ea173f7.js @13286 m=function(n,r,t){if(!t)return!1;if("kol_level"===n||"category"===n){var e=t[n];if(!(null==e?void 0:e.length)||!Array.isArray(r)||r.length!==e.length)return!1;var i=new Set(r.map(function(n){return Number(n)}));return e.every(function(n){return i.has(Number(n))})}var o=t[n];return void 0!=
// CITE 3763_992ea173f7.js @13638 p=function(n,r){return!!n&&Object.entries(n).some(function(n){var t,i,o=(i=2,function(n){if(Array.isArray(n))return n}(t=n)||function(n,r){var t,e,i=null==n?null:"undefined"!=typeof Symbol&&n[Symbol.iterator]||n["@@iterator"];if(null!=i){var o=[],u=!0,l=!1;try{for(i=i.call(n);!(u=(t=i.next
//
// WHAT A READ-BACK CAN COMPARE. The strategy drawer's row of a circle carries circle_condition.condition_circle_info, which the page itself loads back into its edit form (see
// promotion-layered-common.mjs); canonicalCondition / conditionKey / conditionDifferences below put a sent info and a read one into one comparable form — a digit text is the number it
// spells, a list is sorted, an object has its keys sorted and no null member — so that a circle is judged by its conditions too, never only by its commission.
//
// WHAT THIS FILE DOES NOT KNOW. The real strategy-scene answer (which fields it lists, the real option values — for the sales bands in particular, whether yuan or cents —, which options
// are `invalid`); whether the platform accepts a condition the page's form could not produce; whether a `cascade` field (fans_city_code and the like) takes a path or a list of leaves
// (the page's value for it is not read here: a cascade condition is refused); the coverage estimate the page shows (POST /pc/api/strategy/condition/circle/select_kol answers
// data.select_num; not read). Nothing here is checked against the platform.

import { usageError } from '../../errors.mjs';

/** The sales fields the page merges into one range (its `e.Sb` / the table `l` of module 328844). */
const SALES = Object.freeze({ sales_30d_bottom: 'sales_30d_top', sales_30d_top: 'sales_30d_bottom' });
const SALES_LABEL = '近30天结算总额';

/** The filter field names that condition_circle_info keeps under another name (module 513201, `l` reversed). */
const INFO_KEY = Object.freeze({ author_level_new: 'kol_level', main_cate_new: 'category', sales_30d_bottom: 'gmv_bottom', sales_30d_top: 'gmv_top' });
const DEFAULTED = new Set(['kol_level', 'category', 'gmv_bottom', 'gmv_top']);


/** One option of a filter field, as the page reads it (module 328844 `a`). */
function optionOf(n) {
    const label = String(n?.name ?? '');
    const u = n?.value;
    const field = n?.field_name ?? '';
    const value = Object.hasOwn(SALES, field) ? String(u ?? '') : (u === undefined || u === '' || u === '全部' ? '-1' : String(u));
    const out = { label: label || '不限', value, disabled: n?.invalid };
    if (value === '-1') out.unlimitedMeaning = label === '全部' ? 'selectAll' : 'clear';
    return out;
}

/** The options of a field with the page's 不限 ("-1") ensured (module 328844 `f`); the sales fields are left as they are. */
function withUnlimited(options, field) {
    if (field && Object.hasOwn(SALES, field)) return options;
    const mapped = options.map((o) => (o.label === '不限' && o.value !== '-1' ? { ...o, value: '-1', unlimitedMeaning: 'clear' } : o));
    return mapped.some((o) => o.value === '-1') ? mapped : [{ label: '不限', value: '-1', unlimitedMeaning: 'clear' }, ...mapped];
}

/** The options of a cascade field (module 328844 `c`). */
function cascadeOptions(list) {
    return (list ?? []).map((x) => ({ label: x?.name ?? '', value: x?.value ?? '', disabled: !!x?.invalid, children: cascadeOptions(x?.children) }));
}

/** One field of a group as the page models it (module 328844 `v`): an agg, a cascade or an enum, or undefined where the page models nothing. */
function fieldModel(n) {
    const label = n?.name ?? '';
    const field = n?.field_name ?? '';
    const type = n?.type ?? '';
    if (!label) return undefined;
    if (type === 'agg') {
        return { kind: 'agg', label, items: (n?.children?.map((x) => { const m = fieldModel(x); return m && m.kind !== 'agg' ? m : undefined; }).filter(Boolean)) ?? [] };
    }
    if (field) {
        if (type === 'cascade') return { kind: 'cascade', label, fieldName: field, options: cascadeOptions(n?.children) };
        if (type === 'checkbox' || type === 'ratio' || type === 'bool') {
            return { kind: 'enum', label, fieldName: field, multiple: type === 'checkbox', options: withUnlimited((n?.children ?? []).map(optionOf), field) };
        }
    }
    return undefined;
}

/** One group { name, header } as the page models it (module 328844 `s`). */
function groupModels(g) {
    const label = g?.name ?? '';
    const header = g?.header ?? [];
    if (!label || !header.length) return [];
    const aggs = header.map((x) => (x?.children?.length && ['agg', 'ratio', 'checkbox', 'bool'].includes(x?.type ?? '') ? fieldModel(x) : undefined)).filter(Boolean);
    if (aggs.length) return [{ kind: 'agg', label, items: aggs.filter((x) => x.kind !== 'agg') }];
    const field = header[0]?.field_name ?? '';
    if (!field) return [];
    if (field === 'main_cate_new') {
        const options = header.filter((x) => x?.value !== undefined).map((x) => optionOf({ ...x, field_name: field }));
        return [{ kind: 'enum', label, fieldName: field, multiple: true, options, displayAs: 'select' }];
    }
    if (header.some((x) => x?.type === 'cascade')) return [{ kind: 'cascade', label, fieldName: field, options: cascadeOptions(header) }];
    return [{ kind: 'enum', label, fieldName: field, multiple: g?.type === 'checkbox', options: withUnlimited(header.map(optionOf), field) }];
}

/** The two sales fields merged into one range, the nesting of agg groups kept (module 328844 `d`). */
function merged(models) {
    const out = [];
    const seen = new Set();
    for (const e of models) {
        if (e.kind === 'agg') { out.push({ ...e, items: merged(e.items).filter((x) => x.kind !== 'agg') }); continue; }
        if (e.kind === 'enum') {
            if (seen.has(e.fieldName)) continue;
            const peerName = Object.hasOwn(SALES, e.fieldName) ? SALES[e.fieldName] : undefined;
            if (peerName !== undefined) {
                const peer = models.find((x) => x.kind === 'enum' && x.fieldName === peerName && !seen.has(x.fieldName));
                if (peer !== undefined) {
                    const bottom = e.fieldName === 'sales_30d_bottom' ? e : peer;
                    const top = e.fieldName === 'sales_30d_top' ? e : peer;
                    out.push({
                        kind: 'range', label: SALES_LABEL, bottomFieldName: bottom.fieldName, topFieldName: top.fieldName,
                        bottomOptions: bottom.options.filter((o) => o.value !== '-1'), topOptions: top.options.filter((o) => o.value !== '-1'),
                    });
                    seen.add(e.fieldName);
                    seen.add(peer.fieldName);
                    continue;
                }
            }
        }
        out.push(e);
    }
    return out;
}

/** The page's field models of a filter answer's data.headers (module 328844 zY): [] for no headers. */
export function filterModels(headers) {
    return Array.isArray(headers) && headers.length > 0 ? merged(headers.flatMap(groupModels)) : [];
}

/** The defaults the page computes from the models (module 513201 `d`, exported as yh over headers): { kol_level, category (lists of option values), gmv_bottom, gmv_top (option values) } — only what the models have. */
export function circleDefaults(models) {
    const out = {};
    const visit = (n) => {
        if (n.kind === 'agg') { n.items.forEach(visit); return; }
        if (n.kind === 'enum') {
            const values = n.options.filter((o) => o.value !== '-1' && !o.disabled).map((o) => o.value);
            if (n.fieldName === 'author_level_new') out.kol_level = values;
            else if (n.fieldName === 'main_cate_new') out.category = values;
            return;
        }
        if (n.kind === 'range') {
            if (n.bottomFieldName === 'sales_30d_bottom' && n.bottomOptions.length > 0) out.gmv_bottom = n.bottomOptions[0].value;
            if (n.topFieldName === 'sales_30d_top' && n.topOptions.length > 0) out.gmv_top = n.topOptions[n.topOptions.length - 1].value;
        }
    };
    models.forEach(visit);
    return out;
}

/**
 * The form's values (keyed by field_name) as the `condition_circle_info` of the body (module 513201 `d4`), with the page's defaults filled in for the keys left unset. The key order
 * is the page's: the values in the order given, then kol_level, category, gmv_bottom, gmv_top where the defaults supplied them.
 */
export function circleInfoOf(values, defaults) {
    const info = {};
    for (const [field, o] of Object.entries(values)) {
        if (o === undefined) continue;
        const key = Object.hasOwn(INFO_KEY, field) ? INFO_KEY[field] : field;
        if (key === 'kol_level' || key === 'category') {
            const list = (Array.isArray(o) ? o : [o]).filter((x) => x !== undefined && x !== '' && x !== '-1').map(Number).filter((x) => !Number.isNaN(x));
            if (list.length > 0) info[key] = list;
            continue;
        }
        if (key === 'gmv_bottom' || key === 'gmv_top') {
            const c = Array.isArray(o) ? o[0] : o;
            if (c === undefined || c === '' || c === '-1') continue;
            const n = Number(c);
            if (!Number.isNaN(n)) info[key] = n;
            continue;
        }
        info[key] = o;
    }
    if (defaults) {
        const fillList = (key, list) => {
            if (!list?.length) return;
            const cur = info[key];
            if (Array.isArray(cur) && cur.length > 0) return;
            const numbers = list.map(Number).filter((x) => !Number.isNaN(x));
            if (numbers.length > 0) info[key] = numbers;
        };
        const fillNumber = (key, d) => {
            if (d === undefined || d === '' || d === '-1' || info[key] !== undefined) return;
            const n = Number(d);
            if (!Number.isNaN(n)) info[key] = n;
        };
        fillList('kol_level', defaults.kol_level);
        fillList('category', defaults.category);
        fillNumber('gmv_bottom', defaults.gmv_bottom);
        fillNumber('gmv_top', defaults.gmv_top);
    }
    return info;
}

/** Whether a value of the circle's info is the page's default for that key (module 785326 `m`). */
function isDefault(key, value, defaults) {
    if (!defaults) return false;
    if (key === 'kol_level' || key === 'category') {
        const d = defaults[key];
        if (!d?.length || !Array.isArray(value) || value.length !== d.length) return false;
        const set = new Set(value.map(Number));
        return d.every((x) => set.has(Number(x)));
    }
    const d = defaults[key];
    return d !== undefined && d !== '' && d !== '-1' && value !== null && value !== undefined && value !== '' && Number(value) === Number(d);
}

/** Whether a circle's info narrows the creators at all (module 785326 `p`, exported as Es): the page's check behind 请选择达人圈选条件. */
export function isNarrowing(info, defaults) {
    return Boolean(info) && Object.entries(info).some(([key, a]) => {
        if (a === null || a === undefined) return false;
        if (DEFAULTED.has(key) && isDefault(key, a, defaults)) return false;
        return Array.isArray(a) ? a.length > 0 : typeof a === 'string' ? a !== '' && a !== '-1' : (typeof a !== 'number' || !Number.isNaN(a));
    });
}

/** A total order for the members of a list: numbers (ascending), then texts, then booleans, then anything else (by its JSON text) — so that a sorted list reads naturally and sorts the same on both sides. */
function compareCanonical(a, b) {
    const rank = (v) => (typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : typeof v === 'boolean' ? 2 : 3);
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    if (typeof a === 'number') return a - b;
    const x = JSON.stringify(a);
    const y = JSON.stringify(b);
    return x < y ? -1 : x > y ? 1 : 0;
}

/**
 * A condition (a condition_circle_info or any part of one) in the form two of them are compared by: a number stays, a text of digits is the number it spells (the platform may give
 * a level back as "1" where 1 was sent), a list is sorted (nothing says the platform keeps the order), an object has its keys sorted and drops a member that is null or undefined (no
 * condition), anything else stays as it is.
 */
export function canonicalCondition(value) {
    if (typeof value === 'string') return /^-?\d+(\.\d+)?$/.test(value) ? Number(value) : value;
    if (Array.isArray(value)) return value.map(canonicalCondition).sort(compareCanonical);
    if (value !== null && typeof value === 'object') {
        const out = {};
        for (const key of Object.keys(value).sort()) {
            const c = canonicalCondition(value[key]);
            if (c !== null && c !== undefined) out[key] = c;
        }
        return out;
    }
    return value;
}

/** The text two condition_circle_info values are compared as: equal texts are the same conditions (canonicalCondition). */
export const conditionKey = (info) => JSON.stringify(canonicalCondition(info));

/** The top-level keys (sorted) in which two condition_circle_info values differ after canonicalCondition, a key present in one only included; [] for the same conditions. */
export function conditionDifferences(a, b) {
    const x = canonicalCondition(a) ?? {};
    const y = canonicalCondition(b) ?? {};
    const keys = [...new Set([...Object.keys(x), ...Object.keys(y)])].sort();
    return keys.filter((k) => JSON.stringify(x[k]) !== JSON.stringify(y[k]));
}

/** Every field the models name, as Map(field_name → { kind, multiple, options: [{ value, label, disabled }], side?: 'bottom' | 'top' }). A cascade field is listed (kind 'cascade') so that it can be named in a refusal. */
export function fieldIndex(models) {
    const index = new Map();
    const optionsOf = (list) => list.map((o) => ({ value: o.value, label: o.label, disabled: Boolean(o.disabled) }));
    const visit = (n) => {
        if (n.kind === 'agg') { n.items.forEach(visit); return; }
        if (n.kind === 'enum') { index.set(n.fieldName, { kind: 'enum', multiple: n.multiple, options: optionsOf(n.options.filter((o) => o.value !== '-1')) }); return; }
        if (n.kind === 'cascade') { index.set(n.fieldName, { kind: 'cascade' }); return; }
        if (n.kind === 'range') {
            index.set(n.bottomFieldName, { kind: 'bound', side: 'bottom', options: optionsOf(n.bottomOptions) });
            index.set(n.topFieldName, { kind: 'bound', side: 'top', options: optionsOf(n.topOptions) });
        }
    };
    models.forEach(visit);
    return index;
}

const valueText = (v) => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : null);

/**
 * One circle's conditions (an agreement's `conditions`: { "<field_name>": value | [values] }) checked against the models and converted exactly as the page converts the form's values:
 * returns { info (the body's condition_circle_info), values (the form values) } or throws a usage error that lists EVERY problem (an unknown field, a value the field does not list, a
 * single-choice field given several values, a cascade field, a bottom that is not below its top, a circle that narrows nothing). `where` names the circle ("circle 2").
 */
export function circleFromConditions(conditions, models, defaults, where) {
    const problems = [];
    const index = fieldIndex(models);
    const names = [...index.keys()].join(', ') || '(the filter lists no field)';
    if (conditions === null || typeof conditions !== 'object' || Array.isArray(conditions)) {
        throw usageError(`${where}: "conditions" must be an object { "<field_name>": value | [values] } (the filter's field names: ${names})`);
    }
    const values = {};
    for (const [field, given] of Object.entries(conditions)) {
        const spec = index.get(field);
        if (spec === undefined) { problems.push(`unknown condition field "${field.slice(0, 40)}" (the filter's field names: ${names})`); continue; }
        if (spec.kind === 'cascade') { problems.push(`condition field "${field}" is a cascade field: the value the page's form holds for it has never been seen, so it is not supported here`); continue; }
        const list = Array.isArray(given) ? given : [given];
        if (list.length === 0) { problems.push(`condition field "${field}" has an empty list: leave the field out to leave it unset`); continue; }
        const texts = list.map(valueText);
        if (texts.some((x) => x === null)) { problems.push(`condition field "${field}" must be text or numbers (got a value of another type)`); continue; }
        const listed = new Map(spec.options.map((o) => [o.value, o]));
        const bad = texts.filter((x) => !listed.has(x));
        if (bad.length > 0) {
            problems.push(`condition field "${field}": value${bad.length > 1 ? 's' : ''} ${bad.map((x) => JSON.stringify(x.slice(0, 40))).join(', ')} not among its options (${spec.options.slice(0, 12).map((o) => o.value).join(', ')}${spec.options.length > 12 ? ', …' : ''}; "-1" / 不限 is no condition: leave the field out)`);
            continue;
        }
        const disabled = texts.filter((x) => listed.get(x).disabled);
        if (disabled.length > 0) { problems.push(`condition field "${field}": option${disabled.length > 1 ? 's' : ''} ${disabled.map((x) => JSON.stringify(x)).join(', ')} ${disabled.length > 1 ? 'are' : 'is'} disabled (invalid) in the filter`); continue; }
        if (spec.kind === 'bound' && texts.length !== 1) { problems.push(`condition field "${field}" takes one value (a band's bound)`); continue; }
        if (spec.kind === 'enum' && !spec.multiple && texts.length > 1) { problems.push(`condition field "${field}" is a single choice: one value, not ${texts.length}`); continue; }
        if (new Set(texts).size !== texts.length) { problems.push(`condition field "${field}" names the same value twice`); continue; }
        // the form's value for it: a list of texts for a multiple choice, one text otherwise (a band's bound is one text)
        values[field] = spec.kind === 'enum' && spec.multiple ? texts : texts[0];
    }
    if ('sales_30d_bottom' in values && 'sales_30d_top' in values && !(Number(values.sales_30d_bottom) < Number(values.sales_30d_top))) {
        problems.push('the sales band is not a band: sales_30d_bottom must be below sales_30d_top (the page: 请选择正确的区间)');
    }
    if (problems.length > 0) throw usageError(`${where}: ${problems.join('; ')}`);
    const info = circleInfoOf(values, defaults);
    if (!isNarrowing(info, defaults)) {
        throw usageError(`${where}: no condition narrows the creators — every value given is "不限" or equal to the filter's default (all levels, all categories, the whole sales band) — the page refuses that: 请选择达人圈选条件`);
    }
    return { info, values };
}

