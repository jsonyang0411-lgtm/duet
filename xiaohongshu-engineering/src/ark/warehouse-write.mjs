// 仓库管理 / 仓库优先级 的写 (the two warehouse pages of /app-order/warehouse/*, frontend `fulfillmentlogisticsark`): the requests and the judgements around them. Pure — no browser,
// no network. The reads these writes are judged on are src/ark/warehouse.mjs (the two lists) plus two the pages make while a form is open:
//
//   GET /api/edith/zone_info/zones?upper=<code|1>&filter_non_continental=true     → data.data_list [{code, name, upper, leaf_flag, …}]  (the cascader's lazy levels)
//   GET /api/edith/logistics/warehouse/seller_warehouse/list_by_zone?zone_code=   → data [{code, name, …}]  (the warehouses that cover a zone: the priority drawer's rows)
//
// The writes (page code, chunk all/6541.f6b6a6a3.js module 73980 — 仓库管理 — and all/6009.13ed9695.js module 32576 — 仓库优先级; the spec read from them is in
// docs/REVERSE-ENGINEERING.md §第十九轮 「库存 / 仓库」), every call `transform: true`, so the keys on the wire are snake_case (toWire does the conversion):
//
//   POST seller_warehouse/create     {code, name, zone_code, address, contact_name, contact_tel}        新建仓库 (WarehouseModal @4471, call @6388)
//   POST seller_warehouse/update     the same six keys; `code` is locked and sent unchanged             编辑仓库 (call @6876)
//   POST warehouse_coverage/update   {wh_code, zone_list: [zone code, …]}                               配置配送地区 (DeliveryAreaModal @11361, call @12639)
//   POST warehouse_priority/create   {zone_code, warehouse_priority_list: [{wh_code, wh_name}, …]}      设置仓库优先级 (PriorityDrawer, call @7624)
//   POST warehouse_priority/update   {zone_code, warehouse_priority_list: [{wh_code, wh_name, id}, …]}  编辑 (call @8013)
//   POST warehouse_priority/delete   {warehouse_priority_list: [the row's items as listed]}             删除 (call @2057; no zone_code)
//
// What the page does and the platform has never been seen to answer: the account these were built on has no warehouse of its own — both lists are empty — so no row of either list has
// ever been read. The rows are read here as the page's code reads them (the camelCase names of its code, which are snake_case on the wire; either spelling is accepted and anything
// else is SCHEMA_MISMATCH), and every result says "row structure not seen". The zone dictionary and list_by_zone WERE read (shapes above; 2026-10-13).
//
// A warehouse can be created and edited but never deleted or disabled (no such call exists in the page); `code` cannot change after creation.

import { XhsError, usageError } from '../errors.mjs';
import { snakeKey, toWire } from './wire-case.mjs';
import { WAREHOUSE_APP } from './warehouse.mjs';

export const WAREHOUSE_WRITE_APP = WAREHOUSE_APP;

export const WAREHOUSE_WRITE_PATHS = Object.freeze({
    create: 'edith:/logistics/warehouse/seller_warehouse/create',
    update: 'edith:/logistics/warehouse/seller_warehouse/update',
    coverage: 'edith:/logistics/warehouse/warehouse_coverage/update',
    priorityCreate: 'edith:/logistics/warehouse/warehouse_priority/create',
    priorityUpdate: 'edith:/logistics/warehouse/warehouse_priority/update',
    priorityDelete: 'edith:/logistics/warehouse/warehouse_priority/delete',
});

/** The reads the forms make: the zone dictionary (a GET; the page asks it level by level) and the warehouses that cover a zone (a GET). */
export const WAREHOUSE_FORM_PATHS = Object.freeze({
    zones: 'edith:/zone_info/zones',
    byZone: 'edith:/logistics/warehouse/seller_warehouse/list_by_zone',
});

/** The page's limits of the 仓库编码 and 仓库名称 inputs (`max-length` of WarehouseModal @7839 and @8170). */
export const WAREHOUSE_CODE_MAX = 24;
export const WAREHOUSE_NAME_MAX = 50;
/** This tool's own bounds where the page has none (the address and the contact boxes take any text): a longer one is more likely a mistake than an address. */
export const ADDRESS_MAX = 200;
export const CONTACT_MAX = 50;
/** How many zones one coverage write may carry, and how many priority rows one zone may have: this tool's bounds (the page has none). */
export const COVERAGE_MAX = 200;
export const PRIORITY_ROWS_MAX = 100;
/** Levels of the zone cascaders: a warehouse's own zone has 4 (province / city / district / town, the town being the leaf), the coverage select 3 (down to the district). */
export const WAREHOUSE_ZONE_LEVELS = 4;
export const COVERAGE_ZONE_LEVELS = 3;

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 仓库 pages and compare. Nothing was sent.' });
/** A text as one shell word, for the command lines of an undo hint. */
export const shellWord = (s) => (/^[\p{L}\p{N}_.,:/=@%+-]+$/u.test(String(s)) ? String(s) : `'${String(s).replace(/'/g, `'\\''`)}'`);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const ZONE_CODE = /^[A-Za-z0-9_-]{1,32}$/;
const WH_CODE_ASKED = /^[A-Za-z0-9_-]{1,64}$/;
/** The page's own "continue / bypass" kind of flag: never part of any body here (the guard refuses a key that starts like one). */
const CONTINUE_FLAG = /^(ignore|confirm|bypass|force|skip)/i;

// ════════ the page's form rules ════════

/** The page's 仓库编码 rule (WarehouseModal `c`): required, letters / digits / underscore, not only underscores; at most 24 characters. A problem text or null. */
export function warehouseCodeProblem(code) {
    if (typeof code !== 'string' || code === '') return '仓库编码必填';
    if (/^_+$/.test(code)) return '仓库编码不允许仅使用下划线';
    if (!/^[A-Za-z0-9_]+$/.test(code)) return '仓库编码仅允许使用字母、数字、下划线';
    if (code.length > WAREHOUSE_CODE_MAX) return `仓库编码 is ${code.length} characters; the page's input takes at most ${WAREHOUSE_CODE_MAX}`;
    return null;
}

export function warehouseNameProblem(name) {
    if (typeof name !== 'string' || name.trim() === '') return '仓库名称必填';
    if (name.length > WAREHOUSE_NAME_MAX) return `仓库名称 is ${name.length} characters; the page's input takes at most ${WAREHOUSE_NAME_MAX}`;
    return null;
}

export function warehouseAddressProblem(address) {
    if (typeof address !== 'string' || address.trim() === '') return '仓库详细地址必填';
    if (address.length > ADDRESS_MAX) return `the address is ${address.length} characters; this tool takes at most ${ADDRESS_MAX}`;
    return null;
}

export function contactProblem(text, label) {
    if (typeof text !== 'string') return `${label} must be a text (an empty one is allowed)`;
    if (text.length > CONTACT_MAX) return `${label} is ${text.length} characters; this tool takes at most ${CONTACT_MAX}`;
    return null;
}

/** The six keys the create and the update both send, in the page's order. */
const FORM_KEYS = Object.freeze(['code', 'name', 'zone_code', 'address', 'contact_name', 'contact_tel']);

/** The request body of 新建仓库 / 编辑仓库 as the page's transform sends it: snake_case, the page's key order. `zoneCode` is the LAST element of the chosen path. */
export function warehouseFormBody({ code, name, zoneCode, address, contactName, contactTel }) {
    return toWire({ code, name, zoneCode, address, contactName, contactTel });
}

/**
 * The write guard's shape check of create and of update (the same six keys): a problem text or null. A text that the page would send is allowed even when this tool's CLI
 * would not ask for it; a value of another type, a missing key or a key of the "continue" kind is not.
 */
export function warehouseFormProblem(b) {
    for (const k of FORM_KEYS) if (!(k in b)) return `the body has no "${k}" (the page always sends all six of ${FORM_KEYS.join(', ')})`;
    const flag = Object.keys(b).find((k) => CONTINUE_FLAG.test(k));
    if (flag !== undefined) return `the body carries "${flag}": the page sends no continue / bypass flag`;
    return warehouseCodeProblem(b.code) ?? warehouseNameProblem(b.name)
        ?? (typeof b.zone_code === 'string' && ZONE_CODE.test(b.zone_code) ? null : 'zone_code must be the code of the chosen zone (the last element of the cascader\'s path, a text)')
        ?? warehouseAddressProblem(b.address) ?? contactProblem(b.contact_name, 'contact_name') ?? contactProblem(b.contact_tel, 'contact_tel');
}

export const warehouseCreateProblem = warehouseFormProblem;
export const warehouseUpdateProblem = warehouseFormProblem;

// ════════ the zones ════════

/** `--zone` / one element of `--zones`: the codes of the cascader's path from the province down, joined with "/" (the page sends the LAST one). */
export function parseZonePath(text, { maxLevels, flag }) {
    const parts = String(text ?? '').split('/').map((s) => s.trim());
    if (parts.length === 0 || parts.some((p) => !ZONE_CODE.test(p))) {
        throw usageError(`${flag} takes the codes of a zone's path from the province down, joined with "/" (like 110000/110100/110101); got "${String(text).slice(0, 80)}"`);
    }
    if (parts.length > maxLevels) throw usageError(`${flag}: a path has at most ${maxLevels} levels here (got ${parts.length})`);
    if (new Set(parts).size !== parts.length) throw usageError(`${flag}: a zone appears twice in the path "${parts.join('/')}"`);
    return parts;
}

/** The zone query the page sends: `upper` is the parent's code (1 for the root), the dictionary of mainland zones only; no address_version (the account's address gray is not read). */
export const zonesQuery = (upper) => ({ upper, filter_non_continental: true });

/** zone_info/zones → Map(code → { code, name, upper, leaf }) of the children of `upper`. Strict: the list, every item's code and name, `upper` equal to the asked parent, a boolean leaf flag. */
export function parseZones(data, upper) {
    if (!isObject(data)) throw changed('zone_info/zones answered without a data object');
    const list = Object.hasOwn(data, 'data_list') ? data.data_list : data.dataList;
    if (!Array.isArray(list)) throw changed('zone_info/zones answer has no data_list; a missing list is not "no zone below"');
    const out = new Map();
    list.forEach((z, i) => {
        if (!isObject(z) || typeof z.code !== 'string' || z.code === '' || typeof z.name !== 'string') throw changed(`zone_info/zones: item ${i + 1} has no code and name`);
        const up = Object.hasOwn(z, 'upper') ? z.upper : null;
        if (String(up) !== String(upper)) throw changed(`zone_info/zones: item ${z.code} says its parent is ${JSON.stringify(up)}, not ${upper}: the answer is not the one asked for`);
        const leaf = Object.hasOwn(z, 'leaf_flag') ? z.leaf_flag : z.leafFlag;
        if (typeof leaf !== 'boolean') throw changed(`zone_info/zones: item ${z.code} has no boolean leaf_flag`);
        out.set(z.code, { code: z.code, name: z.name, upper: String(up), leaf });
    });
    return out;
}

/**
 * Hold a path to the zone dictionary, level by level, the way the cascader loads it: each code must be among the children of the one before (the root's children for the first).
 * `children(upper)` → Promise<Map> (a reader that caches). `leafRequired` is the warehouse form's rule — the page lets a warehouse's zone be a leaf only (leaf_flag).
 * @returns {Promise<{ok: true, leaf: object} | {ok: false, reason: string}>}
 */
export async function checkZonePath(path, { children, leafRequired = false }) {
    let leaf = null;
    for (let i = 0; i < path.length; i += 1) {
        const upper = i === 0 ? '1' : path[i - 1];
        const found = (await children(upper)).get(path[i]);
        if (!found) return { ok: false, reason: `zone ${path[i]} is not among the zones ${i === 0 ? 'of the top level' : `below ${path[i - 1]}`} of the platform's dictionary (read without address_version: the account's address gray is not read)` };
        leaf = found;
    }
    if (leafRequired && leaf.leaf !== true) return { ok: false, reason: `zone ${leaf.code} is not a leaf of the dictionary (leaf_flag false): the page lets a warehouse's zone be chosen only at the last level (a town / street)` };
    return { ok: true, leaf };
}

// ════════ the rows ════════

/** One field of a row in either spelling (the wire's snake_case, or the camelCase of the page's code); `{ found, value }`. */
function field(row, camel) {
    const snake = snakeKey(camel);
    if (Object.hasOwn(row, snake)) return { found: true, value: row[snake] };
    if (Object.hasOwn(row, camel)) return { found: true, value: row[camel] };
    return { found: false, value: undefined };
}

function optionalText(row, camel, label) {
    const f = field(row, camel);
    if (!f.found || f.value === null) return null;
    if (typeof f.value !== 'string') throw changed(`${label}: ${camel} is not a text`);
    return f.value;
}

/** A zone code of a row: a text, or absent / null / "" for a level the zone does not reach (the page tests `code && push(code)`). */
function zoneCodeOf(row, camel, label) {
    const f = field(row, camel);
    if (!f.found || f.value === null || f.value === '') return null;
    if (typeof f.value !== 'string' || !ZONE_CODE.test(f.value)) throw changed(`${label}: ${camel} is not a zone code (a text)`);
    return f.value;
}

/** A warehouse row (seller_warehouse/list) as the page's code reads it. Row structure never seen on a real account: only what is needed is required. */
export function parseWarehouseRow(raw, i = 0) {
    const label = `warehouse ${i + 1}`;
    if (!isObject(raw)) throw changed(`${label} is not an object`);
    const code = field(raw, 'code');
    if (!code.found || typeof code.value !== 'string' || code.value === '') throw changed(`${label} has no code (a text)`);
    const name = field(raw, 'name');
    if (!name.found || typeof name.value !== 'string') throw changed(`warehouse ${code.value} has no name (a text)`);
    const at = `warehouse ${code.value}`;
    const chain = ['provinceCode', 'cityCode', 'areaCode', 'townCode'].map((k) => zoneCodeOf(raw, k, at)).filter((c) => c !== null);
    const cl = field(raw, 'coverageList');
    let coverage = [];
    if (cl.found && cl.value !== null) {
        if (!Array.isArray(cl.value)) throw changed(`${at}: coverageList is not a list`);
        coverage = cl.value.map((c, j) => {
            if (!isObject(c)) throw changed(`${at}: coverage ${j + 1} is not an object`);
            const path = ['provinceCode', 'cityCode', 'areaCode'].map((k) => zoneCodeOf(c, k, `${at} coverage ${j + 1}`)).filter((x) => x !== null);
            if (path.length === 0) throw changed(`${at}: coverage ${j + 1} has no zone code`);
            return { path, code: path[path.length - 1] };
        });
    }
    return {
        code: code.value, name: name.value, chain, zoneCode: chain.length ? chain[chain.length - 1] : null,
        address: optionalText(raw, 'address', at), contactName: optionalText(raw, 'contactName', at), contactTel: optionalText(raw, 'contactTel', at),
        coverage, coverageListPresent: cl.found && cl.value !== null,
    };
}

/** The warehouse of this code among the rows (a code is unique: a second row with it is a changed answer). */
export function findWarehouse(rows, code) {
    const mine = rows.filter((r) => r.code === code);
    if (mine.length > 1) throw changed(`the 仓库管理 list has warehouse ${code} ${mine.length} times`);
    return mine[0] ?? null;
}

/** A priority row (warehouse_priority/list). `items` keep the row's own objects (`raw`): the delete sends them back as they were listed. */
export function parsePriorityRow(raw, i = 0) {
    const label = `priority row ${i + 1}`;
    if (!isObject(raw)) throw changed(`${label} is not an object`);
    const chain = ['provinceCode', 'cityCode', 'areaCode'].map((k) => zoneCodeOf(raw, k, label)).filter((c) => c !== null);
    if (chain.length === 0) throw changed(`${label} has no zone code (provinceCode / cityCode / areaCode)`);
    const names = ['province', 'city', 'area'].map((k) => optionalText(raw, k, label)).filter((x) => x !== null && x !== '');
    const list = field(raw, 'warehousePriorityList');
    if (!list.found || !Array.isArray(list.value) || list.value.length === 0) throw changed(`${label} has no warehousePriorityList (a non-empty list)`);
    const items = list.value.map((it, j) => {
        if (!isObject(it)) throw changed(`${label}: item ${j + 1} is not an object`);
        const wh = field(it, 'whCode');
        const nm = field(it, 'whName');
        const id = field(it, 'id');
        if (!wh.found || typeof wh.value !== 'string' || wh.value === '') throw changed(`${label}: item ${j + 1} has no whCode (a text)`);
        if (!nm.found || typeof nm.value !== 'string') throw changed(`${label}: item ${j + 1} has no whName (a text)`);
        const idOk = id.found && ((typeof id.value === 'string' && id.value !== '') || Number.isSafeInteger(id.value));
        return { whCode: wh.value, whName: nm.value, id: idOk ? id.value : null, raw: it };
    });
    const codes = items.map((x) => x.whCode);
    if (new Set(codes).size !== codes.length) throw changed(`${label} lists a warehouse twice`);
    return { chain, zoneCode: chain[chain.length - 1], label: names.join('/'), items };
}

/** The priority row of a zone (a zone has at most one: a second is a changed answer). */
export function findPriority(rows, zoneCode) {
    const mine = rows.filter((r) => r.zoneCode === zoneCode);
    if (mine.length > 1) throw changed(`the 仓库优先级 list has zone ${zoneCode} ${mine.length} times`);
    return mine[0] ?? null;
}

/** list_by_zone → the warehouses that cover the zone: [{ code, name }]. The page uses `code` and `name` of each; the answer's `data` is the list itself (verified 2026-10-13: []). */
export function parseCovering(data) {
    if (!Array.isArray(data)) throw changed('list_by_zone answer has no list in data; a missing list is not "no warehouse covers the zone"');
    const out = data.map((w, i) => {
        if (!isObject(w) || typeof w.code !== 'string' || w.code === '' || typeof w.name !== 'string') throw changed(`list_by_zone: warehouse ${i + 1} has no code and name`);
        return { code: w.code, name: w.name };
    });
    if (new Set(out.map((w) => w.code)).size !== out.length) throw changed('list_by_zone lists a warehouse twice');
    return out;
}

// ════════ 新建仓库 / 编辑仓库 ════════

/**
 * What an update means: the page's modal is pre-filled from the list row and the whole form is sent, so the fields not asked for are the row's own. `want` holds only what the caller
 * gave (name, zonePath, address, contactName, contactTel). Returns { conflict } or { form, changed: [field names], carried: [field names] } — `form` is the six values to send.
 */
export function updateForm({ row, want }) {
    const carried = [];
    const take = (k, given, current, label) => {
        if (given !== undefined) return given;
        if (current === null) throw changed(`warehouse ${row.code} has no ${label} in the list row (a row of this kind has never been seen): give it with --${k} so the form is complete — the page would send an empty text`);
        carried.push(label);
        return current;
    };
    const zoneCode = want.zoneCode !== undefined ? want.zoneCode : row.zoneCode;
    if (zoneCode === null) throw changed(`warehouse ${row.code} has no zone code in the list row: give --zone`);
    if (want.zoneCode === undefined) carried.push('zone');
    const form = {
        code: row.code,
        name: take('name', want.name, row.name, 'name'),
        zoneCode,
        address: take('address', want.address, row.address, 'address'),
        contactName: want.contactName !== undefined ? want.contactName : (carried.push('contactName'), row.contactName ?? ''),
        contactTel: want.contactTel !== undefined ? want.contactTel : (carried.push('contactTel'), row.contactTel ?? ''),
    };
    const changedFields = [];
    if (form.name !== row.name) changedFields.push('name');
    if (form.zoneCode !== row.zoneCode) changedFields.push('zone');
    if (form.address !== row.address) changedFields.push('address');
    if (form.contactName !== (row.contactName ?? '')) changedFields.push('contactName');
    if (form.contactTel !== (row.contactTel ?? '')) changedFields.push('contactTel');
    return { form, changed: changedFields, carried };
}

/** What the list must show after a create / update: booleans for the personal fields (the values are never put in a result), values for the name and the zone. */
export function requestedWarehouse(form) {
    return { listed: true, name: form.name, zoneCode: form.zoneCode, addressSame: true, contactNameSame: true, contactTelSame: true };
}

export function observedWarehouse(row, form) {
    if (!row) return { listed: false };
    return {
        listed: true, name: row.name, zoneCode: row.zoneCode,
        addressSame: row.address === form.address,
        // an empty text asked for reads back as an empty text or as nothing: the page's own `|| ""` for the same fields
        contactNameSame: (row.contactName ?? '') === form.contactName,
        contactTelSame: (row.contactTel ?? '') === form.contactTel,
    };
}

// ════════ 配置配送地区 ════════

/** `{wh_code, zone_list}` as the page sends it. */
export function coverageBody({ code, zoneList }) {
    return toWire({ whCode: code, zoneList });
}

/** The write guard's shape check of the coverage write. */
export function warehouseCoverageProblem(b) {
    const flag = Object.keys(b).find((k) => CONTINUE_FLAG.test(k));
    if (flag !== undefined) return `the body carries "${flag}": the page sends no continue / bypass flag`;
    const codeProblem = warehouseCodeProblem(b.wh_code);
    if (codeProblem) return `wh_code: ${codeProblem}`;
    const z = b.zone_list;
    if (!Array.isArray(z) || z.length === 0) return 'zone_list must be a non-empty list of zone codes (the page: 配送地区必填)';
    if (z.length > COVERAGE_MAX) return `zone_list has ${z.length} zones; this tool sends at most ${COVERAGE_MAX}`;
    if (z.some((c) => typeof c !== 'string' || !ZONE_CODE.test(c))) return 'zone_list must hold zone codes (texts of letters and digits)';
    if (new Set(z).size !== z.length) return 'zone_list names a zone twice';
    return null;
}

/**
 * The new coverage of a warehouse. `current` are the row's coverage entries ({path, code}); `want` is { zones: [paths] } (replace the whole list) or { add: [paths], remove: [codes] }.
 * Returns { conflict } or { zoneList, added, removed, unchanged } — `zoneList` keeps the row's own order, then the added zones in the order given.
 */
export function coverageAfter({ current, want }) {
    const have = current.map((c) => c.code);
    let zoneList;
    if (want.zones) {
        zoneList = want.zones.map((p) => p[p.length - 1]);
    } else {
        const gone = new Set(want.remove ?? []);
        const missing = [...gone].filter((c) => !have.includes(c));
        if (missing.length) return { conflict: `not in the warehouse's coverage: ${missing.join(', ')} (it covers: ${have.join(', ') || 'nothing'})` };
        zoneList = have.filter((c) => !gone.has(c));
        for (const p of want.add ?? []) {
            const c = p[p.length - 1];
            if (zoneList.includes(c)) return { conflict: `zone ${c} is already covered (or listed twice)` };
            zoneList.push(c);
        }
    }
    if (new Set(zoneList).size !== zoneList.length) return { conflict: 'a zone is listed twice' };
    if (zoneList.length === 0) return { conflict: 'the coverage would be empty: the page refuses an empty selection (配送地区必填)' };
    if (zoneList.length > COVERAGE_MAX) return { conflict: `the coverage would have ${zoneList.length} zones; this tool sends at most ${COVERAGE_MAX}` };
    const added = zoneList.filter((c) => !have.includes(c));
    const removed = have.filter((c) => !zoneList.includes(c));
    return { zoneList, added, removed, unchanged: added.length === 0 && removed.length === 0 };
}

export const requestedCoverage = (zoneList) => ({ coverage: [...zoneList].sort() });
export const observedCoverage = (row) => (row ? { coverage: row.coverage.map((c) => c.code).sort() } : {});

// ════════ 仓库优先级 ════════

/** `--order a,b,c`: the warehouse codes in the priority order asked, distinct. */
export function parseOrder(text) {
    const codes = String(text ?? '').split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean);
    if (codes.length === 0) throw usageError('--order takes the warehouse codes in priority order, comma-separated (the first is chosen first)');
    if (codes.some((c) => !WH_CODE_ASKED.test(c))) throw usageError('--order takes warehouse codes (letters, digits, "_" and "-")');
    if (new Set(codes).size !== codes.length) throw usageError('--order names a warehouse twice');
    if (codes.length > PRIORITY_ROWS_MAX) throw usageError(`--order names ${codes.length} warehouses; at most ${PRIORITY_ROWS_MAX}`);
    return codes;
}

export function parseZoneCode(text, flag = '--zone') {
    const v = String(text ?? '').trim();
    if (!ZONE_CODE.test(v)) throw usageError(`${flag} takes a zone code (letters, digits, "_" and "-")`);
    return v;
}

export function priorityCreateBody({ zoneCode, list }) {
    return toWire({ zoneCode, warehousePriorityList: list.map((w) => ({ whCode: w.code, whName: w.name })) });
}

export function priorityUpdateBody({ zoneCode, list }) {
    return toWire({ zoneCode, warehousePriorityList: list.map((w) => ({ whCode: w.code, whName: w.name, id: w.id })) });
}

/** The delete's body: the row's own items exactly as the list returned them (their keys snake_cased on the way out, as the page's transform does). */
export function priorityDeleteBody({ items }) {
    return toWire({ warehousePriorityList: items });
}

function priorityListProblem(list, { id }) {
    if (!Array.isArray(list) || list.length === 0) return 'warehouse_priority_list must be a non-empty list';
    if (list.length > PRIORITY_ROWS_MAX) return `warehouse_priority_list has ${list.length} rows; at most ${PRIORITY_ROWS_MAX}`;
    const seen = new Set();
    for (const w of list) {
        if (!isObject(w)) return 'a warehouse_priority_list item must be an object';
        const extra = Object.keys(w).filter((k) => k !== 'wh_code' && k !== 'wh_name' && !(id && k === 'id'));
        if (extra.length) return `an item carries ${extra.join(', ')}: the page sends wh_code, wh_name${id ? ' and id' : ''} only`;
        if (typeof w.wh_code !== 'string' || !WH_CODE_ASKED.test(w.wh_code)) return 'wh_code must be a warehouse code (a text)';
        if (typeof w.wh_name !== 'string' || w.wh_name === '') return 'wh_name must be the warehouse\'s name (a text)';
        if (id && !((typeof w.id === 'string' && w.id !== '') || Number.isSafeInteger(w.id))) return 'id must be the priority record\'s id (a text or a whole number)';
        if (seen.has(w.wh_code)) return `warehouse ${w.wh_code} is listed twice`;
        seen.add(w.wh_code);
    }
    return null;
}

const priorityFlag = (b) => {
    const k = Object.keys(b).find((x) => CONTINUE_FLAG.test(x));
    return k === undefined ? null : `the body carries "${k}": the page sends no continue / bypass flag`;
};

export function priorityCreateProblem(b) {
    if (typeof b.zone_code !== 'string' || !ZONE_CODE.test(b.zone_code)) return 'zone_code must be the chosen zone\'s code (a text)';
    return priorityFlag(b) ?? priorityListProblem(b.warehouse_priority_list, { id: false });
}

export function priorityUpdateProblem(b) {
    if (typeof b.zone_code !== 'string' || !ZONE_CODE.test(b.zone_code)) return 'zone_code must be the row\'s zone code (a text)';
    return priorityFlag(b) ?? priorityListProblem(b.warehouse_priority_list, { id: true });
}

/** The delete has no zone_code: the row's items as listed (any keys the list gave, scalar values), at least one with a wh_code. */
export function priorityDeleteProblem(b) {
    const flag = priorityFlag(b);
    if (flag) return flag;
    const list = b.warehouse_priority_list;
    if (!Array.isArray(list) || list.length === 0) return 'warehouse_priority_list must be the row\'s non-empty list';
    if (list.length > PRIORITY_ROWS_MAX) return `warehouse_priority_list has ${list.length} rows; at most ${PRIORITY_ROWS_MAX}`;
    for (const w of list) {
        if (!isObject(w)) return 'a warehouse_priority_list item must be an object (as the list returned it)';
        if (typeof w.wh_code !== 'string' || !WH_CODE_ASKED.test(w.wh_code)) return 'an item has no wh_code (a text), so it is not a row of the priority list';
        for (const [k, v] of Object.entries(w)) {
            if (CONTINUE_FLAG.test(k)) return `an item carries "${k}": the page sends no continue / bypass flag`;
            if (v !== null && typeof v === 'object') return `item field ${k} is not a plain value: the page replays the row's items as listed, and this write holds them to plain values`;
        }
    }
    return null;
}

/**
 * The order asked against the warehouses it has to be made of (the page lets only the order change, never the set): a permutation, or a reason.
 * `have` are the codes of the warehouses (all that cover the zone, or the row's own).
 */
export function orderProblem(order, have, what) {
    const missing = have.filter((c) => !order.includes(c));
    const unknown = order.filter((c) => !have.includes(c));
    if (!missing.length && !unknown.length) return null;
    return `--order must list exactly the warehouses ${what} (the page only re-orders them): ${have.join(', ')}`
        + `${missing.length ? `; missing: ${missing.join(', ')}` : ''}${unknown.length ? `; not among them: ${unknown.join(', ')}` : ''}`;
}

/** What the priority list must show after a create / update: the zone's row with the warehouses in the order asked. */
export const requestedPriority = (order) => ({ order: [...order] });
export const observedPriority = (row) => (row ? { order: row.items.map((x) => x.whCode) } : {});
