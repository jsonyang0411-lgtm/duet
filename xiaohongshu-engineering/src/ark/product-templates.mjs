// 商品 · 商品模板 (the 发布商品 page's 「模板」 select: 存为新模板, the per-option rename and delete): the list, and the requests that create, rename and delete one. Pure — no browser, no network.
//
// A product template is a piece of the publish form (the 基础信息 — attributes and brand —, the 规格, a size table) that the seller keeps per LEAF CATEGORY and per type, to fill into later forms.
// It is not an item, a SKU or a listing; nobody but the seller sees it and no money is involved; applying one is client-side only. Page code (itemark chunk 5022, component GoodTemplateInfo;
// the spec read from it is in docs/REVERSE-ENGINEERING.md §第十九轮), `transform:false`, so the keys are the camelCase of the code on the wire:
//
//   POST product/get_product_template_list     {categoryId, templateTypeList: [1]}   → data {response: {success, code}, productTemplateInfoMap: {"1": [{id, name, basicInfo, …}]}}
//   POST product/create_product_template       {categoryId, name, templateType, templateInfo}   → data.templateBasicInfo.id
//   POST product/update_product_template       {categoryId, templateId, name, templateType}     (the rename; the same path also takes {categoryId, templateId, templateInfo, templateType} to
//                                                                                                 replace the content — not built, and the write guard refuses a body with templateInfo)
//   POST product/delete_product_template       {categoryId, templateId}
//
// templateType: 1 基础信息, 2 规格, 3 标准尺码表, 4 推荐尺码表, 5 模特试穿尺码表, 6 尺码表（新）, 7 推荐尺码表（新）. The page's name rule: not empty, at most 20 characters ("模板名称不能为空" /
// "模板名称最多输入20字符"). What is built here: create a 基础信息 template with an EMPTY content ({basicInfo: {}}), rename any template, delete any template. The content of a template (the seller's
// attributes and brand) is never read or printed — only its id, type and name; the names of its other fields are reported.

import { XhsError, usageError } from '../errors.mjs';

export const TEMPLATE_APP = 'itemark';
export const TEMPLATE_PATHS = Object.freeze({
    list: 'edith:/product/get_product_template_list',
    create: 'edith:/product/create_product_template',
    update: 'edith:/product/update_product_template',
    delete: 'edith:/product/delete_product_template',
});
export const TEMPLATE_TYPES = Object.freeze({ 1: '基础信息', 2: '规格', 3: '标准尺码表', 4: '推荐尺码表', 5: '模特试穿尺码表', 6: '尺码表（新）', 7: '推荐尺码表（新）' });
/** The page's text box: a name has at most this many characters. */
export const TEMPLATE_NAME_MAX = 20;

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const idText = /^[A-Za-z0-9_-]+$/;
/** A template id as the platform gives it: a text, or a whole number (the reply templates' ids are numbers). */
const validId = (v) => (typeof v === 'string' && idText.test(v)) || Number.isSafeInteger(v);

export function checkCategory(categoryId) {
    if (typeof categoryId !== 'string' || !idText.test(categoryId)) throw usageError('--category is required (the LEAF category id of the templates; "xhs item --item-id <id> --raw" shows an item\'s category_id)');
    return categoryId;
}

export function checkType(type) {
    const n = Number(type);
    if (!Number.isInteger(n) || !Object.hasOwn(TEMPLATE_TYPES, n)) throw usageError(`--type must be one of ${Object.entries(TEMPLATE_TYPES).map(([k, v]) => `${k} ${v}`).join(' · ')}`);
    return n;
}

export function checkName(name) {
    if (typeof name !== 'string' || name.trim() === '') throw usageError('--name is required (not empty)');
    if ([...name].length > TEMPLATE_NAME_MAX) throw usageError(`--name is ${[...name].length} characters; the page takes at most ${TEMPLATE_NAME_MAX} (模板名称最多输入20字符)`);
    return name;
}

export function checkTemplateId(id) {
    if (!validId(id)) throw usageError('--id is required (the template\'s id, as "xhs product-templates" lists it)');
    return id;
}

/** The list request body: the types asked for, as the page asks for the 基础信息 select ([1]). */
export const listBody = (categoryId, types) => ({ categoryId: checkCategory(categoryId), templateTypeList: types.map(checkType) });

/**
 * list → { templates: [{ type, id, name }], count, otherFields }. Strict: the inner verdict, the map, each type key 1..7 with a list, each template with a text id and a text name, no id
 * twice. A template's content (basicInfo, saleInfo, …) is never carried — its field NAMES are reported in `otherFields`.
 */
export function readProductTemplates(data) {
    if (!isObject(data)) throw changed('商品模板: the answer\'s data is not an object');
    const inner = data.response;
    if (!isObject(inner) || typeof inner.success !== 'boolean') throw changed('商品模板: the answer has no response.success verdict');
    if (inner.success !== true) {
        throw new XhsError('PLATFORM_ERROR', `商品模板 answered ok but its inner response says failure (code ${inner.code ?? '-'}): ${inner.msg || inner.message || '(no message)'}`, { platformStated: true, responseReceived: true });
    }
    const map = data.productTemplateInfoMap;
    if (!isObject(map)) throw changed('商品模板: the answer has no productTemplateInfoMap object; a missing map is not "no template"');
    const templates = [];
    const other = new Set();
    const seen = new Set();
    for (const [key, list] of Object.entries(map)) {
        if (!/^[1-7]$/.test(key)) throw changed(`商品模板: a type key "${key}" that is not 1..7`);
        if (!Array.isArray(list)) throw changed(`商品模板: the list of type ${key} is not a list`);
        for (const t of list) {
            if (!isObject(t)) throw changed(`商品模板 of type ${key} is not an object`);
            if (!validId(t.id)) throw changed(`商品模板 of type ${key} has no usable id (a text or a whole number)`);
            if (typeof t.name !== 'string') throw changed(`商品模板 ${t.id} has no name`);
            if (seen.has(String(t.id))) throw changed(`商品模板 id ${t.id} appears twice`);
            seen.add(String(t.id));
            templates.push({ type: Number(key), id: t.id, name: t.name });
            for (const k of Object.keys(t)) if (k !== 'id' && k !== 'name') other.add(k);
        }
    }
    return { templates, count: templates.length, otherFields: [...other].sort() };
}

/** create: a 基础信息 template with an empty content, named as asked. */
export function createBody({ categoryId, name }) {
    return { categoryId: checkCategory(categoryId), name: checkName(name), templateType: 1, templateInfo: { basicInfo: {} } };
}
/** rename: the page's body for 「编辑」 of a name. */
export function renameBody({ categoryId, templateId, name, templateType }) {
    return { categoryId: checkCategory(categoryId), templateId: checkTemplateId(templateId), name: checkName(name), templateType: checkType(templateType) };
}
export function deleteBody({ categoryId, templateId }) {
    return { categoryId: checkCategory(categoryId), templateId: checkTemplateId(templateId) };
}

const find = (templates, type, id) => templates.find((t) => t.type === type && String(t.id) === String(id)) ?? null;

/**
 * Before anything is sent. `templates` is the list of the category and type now. create: a template of type 1 with the same name → at desired; rename: an id that is not there is a conflict, the
 * same name is at desired; delete: an id that is not there is already gone.
 */
export function judgeProductTemplate(action, { templates, type, name, id }) {
    if (action === 'create') {
        const same = templates.find((t) => t.type === 1 && t.name === name);
        return same ? { atDesired: true, row: same } : {};
    }
    const row = find(templates, type, id);
    if (action === 'rename') {
        if (!row) return { conflict: `no template of type ${type} has the id ${id} in this category ("xhs product-templates" lists them)` };
        return row.name === name ? { atDesired: true, row } : { row };
    }
    if (action === 'delete') return row ? { row } : { atDesired: true };
    throw usageError(`--action must be create, rename or delete (got "${action}")`);
}

/** What the list after the write says, in the fields the write asked for. */
export function observedAfter(action, { before, after, type, name, id }) {
    const count = after.length;
    if (action === 'create') {
        const known = new Set(before.map((t) => String(t.id)));
        const mine = after.find((t) => !known.has(String(t.id)) && t.type === 1 && t.name === name) ?? null;
        return { id: mine ? mine.id : null, observed: { newName: mine ? mine.name : undefined, count } };
    }
    const row = find(after, type, id);
    if (action === 'rename') return { id, observed: { name: row ? row.name : undefined, count } };
    return { id, observed: { present: Boolean(row), count } };
}

export function requestedAfter(action, { before, name }) {
    if (action === 'create') return { newName: name, count: before.length + 1 };
    if (action === 'rename') return { name, count: before.length };
    return { present: false, count: before.length - 1 };
}
