// What `compass index-config` / `index-config-set` (the 指标配置 drawer of the 罗盘 pages) and `compass homepage-modules` / `homepage-modules-set` (the 定制首页
// dialog of the home page) share: the answer both reads give, its checks, its projection, the code lists the writes take, and the one flow of the two writes.
//
// THE ANSWER (GET /compass_api/config_center/shop/index_config?scene_identity=<scene>, 22 captures of 18 scenes; GET /compass_api/shop/common/homepage/module_list?
// scene_identity=pc_homepage_card_v3, 1 capture — the same shape, checked in 23 answers):
//   { st: 0, msg: "", data: { is_default (bool), index_group_list: [ group… ], selected_index_list: [ index… ] } }
//   group = { group_code, group_name, group_hover (text, "" when none), is_leaf (bool), index_list: [ index… ], index_group_list: [ group… ] } — a leaf group (is_leaf true)
//           holds indexes and no subgroups, a parent holds subgroups and no indexes; group codes are NOT unique (two captures repeat one), so they are never a key;
//   index = { index_code, index_name, index_tips (text, "" when none), index_type (int), index_unit (text: "price" | "number" | "ratio" | ""), is_selected (bool) }.
// Seen in all 23: an index code occurs once in a scene; selected_index_list holds exactly the indexes whose is_selected is true, each identical to its entry in the groups;
// its ORDER is the page's display order and differs from the groups' order in 10 of 22 (so order is part of the state); is_default was true in every capture (never a customised
// scene). One entry of one scene (a group of shop_product_card_core_data_offline_real_free) is a blank placeholder — code "" and name "", type 0, unit "", never selected:
// it is read as a placeholder (counted, never an index, never a choice). index_type is the page's enum — COMMON 0, FIXED 1, CHECK_SUPPORT_CANCEL 2, FIXED_DISABLE_DROP 4
// (compass/shop_home/static/js/async/shop_home.cb4bfbe2.js @403766: `R=((i={})[i.COMMON=0]="COMMON",i[i.FIXED=1]="FIXED",…`): the page disables the checkbox of a FIXED and
// of a FIXED_DISABLE_DROP index (it cannot be deselected) and does not let a FIXED_DISABLE_DROP index be dragged or dropped on; types 0, 1 and 4 were seen. Not seen: an empty
// group list, a customised scene (is_default false), a type other than 0 / 1 / 4.
//
// WHAT THE PAGE DOES WHEN IT CHANGES A SELECTION (the same drawer component for every scene, shop_home.cb4bfbe2.js @405954, function `complete`): it sends only when the new list
// is not empty and differs — JSON.stringify compares, so ORDER counts — from the loaded one, as
//   createRequest("/compass_api/config_center/".concat(scope,"/modify_index"),"post")({scene_identity:y,index_selected_list:g.current})
// (scope "shop" for a merchant account, @404560) and, for the home page's 定制首页, `(0,b.POA)({scene_identity:W,index_selected_list:y.map(function(e){return e.code})})` (@314073;
// modify_module_list; W is "pc_homepage_card_v4" when the page's experiment flag is 1 and "pc_homepage_card_v3" otherwise, @310031). Neither call reads the answer (the list is updated in the page's own state at once), and an empty list is refused by the page ("请至少选择一个指标", @406428).
// The drawer also warns "注意：指标最少选择N个，最多选M个" when a selection goes past its per-scene limits (props of each use, @394986 and @395203: not in the answer), so the limits are not
// known here: the platform's own answer decides. The page's drag rules are not replicated; a FIXED / FIXED_DISABLE_DROP index that is selected stays in the list (the command refuses
// a list without it, as the page does not let it be removed).

import { usageError } from '../../errors.mjs';
import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { finishWrite, identityAdvice, makeWriteTransport, mapLimit } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { isObject, mismatch, needBoolean, needInteger } from './analysis-common.mjs';
import { compassWriteRequest, parseBusinessSuccess } from './write-common.mjs';

/** The page's index_type enum (see the header). Own keys only; a code outside it keeps its number with a null name. */
export const INDEX_TYPES = Object.freeze({ 0: 'common', 1: 'fixed', 2: 'check-support-cancel', 4: 'fixed-disable-drop' });
const typeName = (t) => (Object.hasOwn(INDEX_TYPES, t) ? INDEX_TYPES[t] : null);
/** The types whose checkbox the page disables: they cannot be deselected. */
const isFixed = (type) => type === 1 || type === 4;

const SCENE = /^[a-z][a-z0-9_]{2,79}$/;
const CODE = /^[a-z][a-z0-9_]{0,79}$/;
const MAX_DEPTH = 6;

/** One index entry as the answer has it; `blank` marks the placeholder (code "" and name ""). Every field is required and typed. */
function entryOf(x, what, where) {
    if (!isObject(x)) throw mismatch(what, `${where} is not an object`);
    const text = (k) => { if (typeof x[k] !== 'string') throw mismatch(what, `${where}: "${k}" is ${x[k] === undefined ? 'missing' : 'not a string'}`); return x[k]; };
    const e = {
        code: text('index_code'), name: text('index_name'), tips: text('index_tips'), type: needInteger(x, 'index_type', `${what} ${where}`), unit: text('index_unit'),
        selected: needBoolean(x, 'is_selected', `${what} ${where}`),
    };
    e.blank = e.code === '';
    if (e.blank && (e.name !== '' || e.selected)) throw mismatch(what, `${where} has no code but has a name or is selected (the one blank placeholder seen had neither)`);
    return e;
}

function groupsOf(list, what, where, depth, leaves, blanks) {
    if (!Array.isArray(list)) throw mismatch(what, `${where} is ${list === undefined ? 'missing' : 'not a list'}`);
    if (depth > MAX_DEPTH) throw mismatch(what, `${where} is nested deeper than ${MAX_DEPTH} levels (the captures had 2)`);
    return list.map((g, i) => {
        const at = `${where}[${i}]`;
        if (!isObject(g)) throw mismatch(what, `${at} is not an object`);
        const text = (k) => { if (typeof g[k] !== 'string') throw mismatch(what, `${at}: "${k}" is ${g[k] === undefined ? 'missing' : 'not a string'}`); return g[k]; };
        const code = text('group_code');
        if (code === '') throw mismatch(what, `${at} has no group_code`);
        const indexes = g.index_list;
        if (!Array.isArray(indexes)) throw mismatch(what, `${at}: "index_list" is ${indexes === undefined ? 'missing' : 'not a list'}`);
        const out = {
            code, name: text('group_name'), hover: text('group_hover'), leaf: needBoolean(g, 'is_leaf', `${what} ${at}`),
            indexes: indexes.map((x, k) => {
                const e = entryOf(x, what, `${at}.index_list[${k}]`);
                if (e.blank) { blanks.count += 1; return e; }
                if (leaves.has(e.code)) throw mismatch(what, `the index code ${e.code.slice(0, 40)} occurs twice in the groups (every captured answer listed a code once)`);
                leaves.set(e.code, e);
                return e;
            }),
            groups: groupsOf(g.index_group_list, what, `${at}.index_group_list`, depth + 1, leaves, blanks),
        };
        if (out.leaf && out.groups.length > 0) throw mismatch(what, `${at} is a leaf group but holds subgroups`);
        if (!out.leaf && out.indexes.length > 0) throw mismatch(what, `${at} is not a leaf group but holds indexes`);
        return out;
    });
}

/**
 * The answer, checked: { isDefault, groups (a tree of { code, name, hover, leaf, indexes, groups }), selected (the page's display order), leaves (Map code → entry,
 * placeholders left out), blanks }. A field every captured entry carried is required; the selected list must be exactly the entries whose is_selected is true, each equal to
 * its entry in the groups, each code once — an answer that contradicts itself is a changed answer, not data. An empty group list is a legitimate shape (nothing offered).
 */
export function configOf(json, what) {
    const data = json?.data;
    if (!isObject(data)) throw mismatch(what, '"data" is missing or not an object');
    const isDefault = needBoolean(data, 'is_default', what);
    const leaves = new Map();
    const blanks = { count: 0 };
    const groups = groupsOf(data.index_group_list, what, 'index_group_list', 1, leaves, blanks);
    const list = data.selected_index_list;
    if (!Array.isArray(list)) throw mismatch(what, `"selected_index_list" is ${list === undefined ? 'missing' : 'not a list'}`);
    const seen = new Set();
    const selected = list.map((x, i) => {
        const e = entryOf(x, what, `selected_index_list[${i}]`);
        if (e.blank) throw mismatch(what, `selected_index_list[${i}] is a blank entry (the placeholder is never selected)`);
        if (seen.has(e.code)) throw mismatch(what, `selected_index_list names ${e.code.slice(0, 40)} twice`);
        seen.add(e.code);
        const leaf = leaves.get(e.code);
        if (!leaf) throw mismatch(what, `selected_index_list names ${e.code.slice(0, 40)}, which no group offers`);
        if (!e.selected || leaf.name !== e.name || leaf.type !== e.type || leaf.unit !== e.unit || leaf.tips !== e.tips) {
            throw mismatch(what, `selected_index_list and the groups disagree about ${e.code.slice(0, 40)} (every captured pair was identical)`);
        }
        return e;
    });
    for (const [code, leaf] of leaves) {
        if (leaf.selected !== seen.has(code)) throw mismatch(what, `is_selected of ${code.slice(0, 40)} disagrees with selected_index_list`);
    }
    return { isDefault, groups, selected, leaves, blanks: blanks.count };
}

// ---- the read's projection ------------------------------------------------------------------------------------------------------

const orNull = (s) => (s === '' ? null : s);
const indexView = (e) => ({ code: e.code, name: orNull(e.name), type: e.type, typeName: typeName(e.type), unit: orNull(e.unit), tips: orNull(e.tips) });
const groupView = (g) => ({ code: g.code, name: orNull(g.name), leaf: g.leaf, indexes: g.indexes.filter((e) => !e.blank).map((e) => ({ ...indexView(e), selected: e.selected })), groups: g.groups.map(groupView) });

/** The codes of the selection in the page's order as the text --indexes and --from take: "a,b,c". */
export const codesText = (cfg) => cfg.selected.map((e) => e.code).join(',');

/** What a read command prints: the selection in display order, the groups it was chosen from, and the counts. */
export function projectConfig(cfg) {
    return {
        isDefault: cfg.isDefault,
        selected: cfg.selected.map(indexView),
        selectedCodes: codesText(cfg),
        groups: cfg.groups.map(groupView),
        counts: { groups: countGroups(cfg.groups), indexes: cfg.leaves.size, selected: cfg.selected.length, blankPlaceholders: cfg.blanks },
    };
}
const countGroups = (gs) => gs.reduce((n, g) => n + 1 + countGroups(g.groups), 0);

/** One GET of a scene's configuration over an open transport: checked. `spec`: { path, headers, what }. */
export async function readConfig(t, scene, spec) {
    const site = SITES.compass;
    const json = await readJson(t, site, buildRequest({ site, path: spec.path, query: { scene_identity: scene }, headers: spec.headers }), { what: spec.what });
    return configOf(json, spec.what);
}

// ---- options -------------------------------------------------------------------------------------------------------------------

/** --scene: required, a scene identity as the captures wrote them (lower-case words joined by underscores). */
export function sceneOption(v) {
    if (v === undefined) throw usageError('--scene is required (the scene identity of the page\'s indicator drawer)');
    if (typeof v !== 'string' || !SCENE.test(v)) throw usageError(`--scene must be a scene identity such as homepage_shop_trade_overview_v3 (lower-case words and digits joined by _) (got "${String(v).slice(0, 60)}")`);
    return v;
}

/** A list of index codes as the writes take it: "a,b,c" — no spaces, no empty element, no repeat, each code as the captures wrote them, at most 200. */
export function parseCodeList(text, name, { max = 200 } = {}) {
    if (typeof text !== 'string' || text === '') throw usageError(`--${name} needs at least one index code`);
    const codes = text.split(',');
    for (const c of codes) {
        if (!CODE.test(c)) throw usageError(`--${name}: "${c.slice(0, 40)}" is not an index code (lower-case words and digits joined by _, no spaces, no empty element)`);
    }
    if (new Set(codes).size !== codes.length) throw usageError(`--${name} names the same index code twice`);
    if (codes.length > max) throw usageError(`--${name} names ${codes.length} codes; at most ${max}`);
    return codes;
}

// ---- the write -----------------------------------------------------------------------------------------------------------------

/**
 * Why a requested selection cannot be sent, by the page's own rules (an empty list is a usage error long before). `rules`: { keepFixed (the drawer: a FIXED / FIXED_DISABLE_DROP
 * index that is selected stays — its checkbox is disabled), pool ('all': any index of any group; 'first-group': the home page's dialog offers only the first group's indexes) }.
 * A code nothing offers; a fixed index the list leaves out (when keepFixed).
 */
export function refusalsFor(cfg, codes, rules = { keepFixed: true, pool: 'all' }) {
    const out = [];
    const few = (list) => `${list.slice(0, 3).join(', ')}${list.length > 3 ? ` (and ${list.length - 3} more)` : ''}`;
    const offered = rules.pool === 'first-group' ? new Set((cfg.groups[0]?.indexes ?? []).filter((e) => !e.blank).map((e) => e.code)) : cfg.leaves;
    const unknown = codes.filter((c) => !offered.has(c));
    if (unknown.length) out.push(`${rules.pool === 'first-group' ? 'the dialog does not offer' : 'no group of this scene offers'} ${few(unknown)}`);
    if (rules.keepFixed) {
        const dropped = cfg.selected.filter((e) => isFixed(e.type) && !codes.includes(e.code)).map((e) => e.code);
        if (dropped.length) out.push(`${few(dropped)} cannot be deselected: the page keeps a FIXED index selected and disables its checkbox`);
    }
    return out;
}

/**
 * One run of a selection write, end to end. `spec`: { command, endpointName, readPath, readHeaders, what, setPath, setHeaders (write-common appHeaders: true | false | 'conv'),
 * body(scene, codes) → the page's payload, dialog (words for the result), sceneHelp }. The order is the base's: usage checks, makeWriteTransport, identityAdvice, the read,
 * runWritePlan (one send), finishWrite. The plan id is the scene (a setting, not a digit id), so there is no --agreement: the agreement is --scene, --indexes and --from.
 */
export async function runSelectionWrite(opts, ctx, spec) {
    const site = SITES.compass;
    const scene = (spec.sceneOf ?? ((o) => sceneOption(o.scene)))(opts);
    if (opts.indexes === undefined) throw usageError('--indexes is required: the whole selection in display order, for example a,b,c');
    const codes = parseCodeList(opts.indexes, 'indexes');
    const from = opts.from === undefined ? null : parseCodeList(opts.from, 'from').join(',');
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const read = (tt) => readConfig(tt, scene, { path: spec.readPath, headers: spec.readHeaders, what: spec.what });
        const [before] = await mapLimit([scene], () => read(t));
        const current = codesText(before);
        const desired = codes.join(',');
        const located = before.leaves.size > 0;
        const reasons = located ? refusalsFor(before, codes, spec.rules ?? { keepFixed: true, pool: 'all' }) : [];
        const body = spec.body(scene, codes);
        const plan = {
            id: scene,
            current,
            desired,
            noChange: located && current === desired,
            located,
            blocked: reasons,
            previewDetail: located ? (reasons.length ? `refused by the page's own rules: ${reasons.join('; ')}; nothing is sent for it` : undefined)
                : `the platform offers no ${spec.unit ?? 'indicators'} for this scene (an unknown scene?); nothing is sent for it`,
            approvedCurrent: from ?? undefined,
            matches: (value) => value === desired,
            watched: { isDefault: before.isDefault },
            conflictCheck: async () => codesText(await read(t)),
        };
        const result = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'scene', endpointName: spec.endpointName, attempts: () => writeAttempts(t),
            maxTargets: 1, restorable: true, parse: parseBusinessSuccess,
            describeRequest: () => ({ method: 'POST', path: spec.setPath, body }),
            send: () => sendWrite(t, site, compassWriteRequest(site, spec.setPath, body, { appHeaders: spec.setHeaders })),
            verify: async (asked) => new Map(await mapLimit(asked, async (p) => {
                const after = await read(t);
                return [p.id, { state: codesText(after), isDefault: after.isDefault }];
            })),
            readValue: (row) => row.state,
            // whether the platform still calls the scene "default" after a change is reported when it moves, never a side effect
            expectFields: ['isDefault'],
        });
        return finishWrite({
            site, command: spec.command, execute: opts.execute, run: result, ctx,
            extra: {
                scene,
                read: {
                    what: spec.dialog, isDefault: before.isDefault, selectedCount: before.selected.length, selectedCodes: current, requestedCodes: desired,
                    note: 'the page limits how many indicators a scene takes (minimum and maximum are props of each use of the drawer, not in the answer); the platform\'s own answer decides',
                },
                wayBack: `dy compass ${spec.command} --scene ${scene} --indexes ${current} --from ${desired}`,
            },
        });
    } finally {
        t.close();
    }
}
