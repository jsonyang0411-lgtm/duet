// `fxg product-schema`: the publish form the platform serves for a category, for a copy of a product, or for an existing product — what
// `fxg product-create` fills in and what it reads back. MODULE-MAP FX-03 (商品维护: 创建/编辑). Read only as far as this tool goes: it sends ONE request for a form and no
// write. Whether the PLATFORM records a publish session (an auto-draft) for such a request is not known (handoff D-5: evidence requests E1 and E4), so "nothing is created" is
// not claimed here.
//
// EVIDENCE GRADE B (see create-schema.mjs, whose header holds the whole account): the request is the schema library's own
// POST /product/tproduct/getSchema { context } that the 商品发布 page (/ffa/g/create) makes; nothing of it or of its answer has been captured on
// the wire (evidence request E1). `--category-id` is the category picker's own call for a normal goods type ({ context, model }, create-schema.mjs `categoryContext` /
// `categoryModel`), grade B with the readings that header lists (the picture entry of the model, URL-derived context keys, only the normal goods type). The answer is
// checked against the shape the page's code reads (data.model = a map of nodes, actions?, context?, global?) and anything else is SCHEMA_MISMATCH — a form that does not look
// like a form is never shown as "no fields". --raw hands on the platform's whole answer untouched, which is also how to see what the projection leaves out.
// The context in the result is the ANSWER's (`context.fromAnswer`); when the answer carries none, nothing is shown as if it did. Whose form it is (`named`) comes from the answer alone.
//
// What one request answers, by source:
//   --category-id <leaf category id>  a fresh form of that category (the picker's call: category_id, operation_type select_normal,normal, and its model) — the fields, which are
//                                     required, their rules: what a create in that category has to fill in (brand, qualification, attributes,
//                                     SKU, price, stock, freight, delivery, after-sale … are nodes of this form, whatever the platform serves)
//   --copy-id <product id>            the form pre-filled from that product (context: operation_type fast_publish, feature copy_product_id)
//   --product-id <product id>         the form of an existing product (context: product_id) — the way to read back what the platform stored
// The 商品管理 list offers 复制商品 by opening /ffa/g/create?copyid=<id>; the copy context is what that page builds from it (main.72e835e5.js `g3`).
//
// Units and enumerations: none are interpreted. A node's value is shown as its kind (text(n), list(n), object(k), number, boolean, null, none), or in
// full with --node. Codes, units and option lists stay the platform's own words.
// Not verified: the request and the answer on the wire; that every node has the members the checks assume; the HTTP form.

import { usageError } from '../../errors.mjs';
import { readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { checkId, singleOption } from './create-spec.mjs';
import {
    FORM_TIMEOUT_MS, actionIndex, categoryContext, categoryModel, checkForm, copyContext, findUnsafeNumbers, initialValues, isEmptyRequired, namedProduct, newPublishId, nodeRow, parseSchema,
    productContext, schemaRequest, submitNodeValue, valueKind,
} from './create-schema.mjs';

const MAX_NODES = 50;

/**
 * What every result and the help say about the publish id of this read. The page builds `session_publish_id` as `<shop id><ms><2 digits>` (`shop_id || id` of its user info, `""` when it has
 * none: main.72e835e5.js module 68671, raw offset 183058) and the write commands of this loop do the same; this read sends `<ms><2 digits>`, because it needs no shop id for anything else and a
 * shop-info read first would be one more request (and one more way to fail) in a read. Whether the platform looks at the prefix is not known — an open difference, settled by comparing with the
 * page's own getSchema (evidence request E1a) — so it is named here, not hidden and not claimed harmless.
 */
export const PUBLISH_ID_NOTE = 'the request\'s session_publish_id carries no shop-id prefix (the page\'s is <shop id><ms><2 digits> once it knows the shop, and the write commands build that one): '
    + 'whether the platform cares is not known (evidence request E1a)';

// The options that take ONE value are lists for the parser (a repeated one would otherwise silently keep only the last: another product's form, another node); `singleOption` refuses a repeat.
export const options = {
    'category-id': { type: 'list' }, 'copy-id': { type: 'list' }, 'product-id': { type: 'list' },
    node: { type: 'list' }, 'required-only': { type: 'boolean' }, template: { type: 'boolean' }, raw: { type: 'boolean' },
    ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg product-schema — the publish form of a category, of a copy of a product, or of an existing product (read only)

  --category-id <n>    the LEAF category id: the form a new product of that category has to fill in (see \`fxg categories\`). The request is the category picker's own call for a
                       normal goods type (its context and its first-fetch model); create-schema.mjs lists what is still a reading (the picture entry of the model, URL-derived
                       context keys, auction-type shops)
  --copy-id <id>       the form pre-filled from that product (what the list's 复制商品 opens)
  --product-id <id>    the form of an existing product (read back what the platform stored)
                       exactly one of the three
  --node <a,b,…>       show these nodes in full (label, flags, rules, items, columns, value, and every other member the platform sent — options, tips … — as \`config\`), at most ${MAX_NODES}
  --required-only      list only the nodes the platform marks required
  --template           also give an agreement file to fill in for \`fxg product-create\`: the source, the mode left to you, and a null for every required node that is still empty
  --raw                the platform's whole answer, untouched (nothing projected)
  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request: POST /product/tproduct/getSchema with the page's own context — the page's own request for a form. This tool sends no write with it; whether the platform records
a publish session for such a request (an auto-draft) is not known. The request's session_publish_id carries no shop-id prefix (the page's has one once it knows the shop, and the write
commands build that one): not known to matter (evidence request E1a). The result lists every
node of the form: id, label, whether it is required / available / disabled, its value's kind, the platform's rules by type, how many children /
columns it has, how many of the platform's actions depend on it or can change it, and the platform's own error text if it sent one. \`checks\`
sets the page's own validators (required, min, max, precision, max_length, min_length, max_input_num, reg_exp, array_min_length, array_max_length,
must_equal, array_item_value_max_length) over the values as served — on nodes, on the children of a map value and on table columns: \`violations\` is what they find,
\`notEvaluated\` the rules that need the page's expression engine or the platform, or that sit on the children of a list value (never counted as passed, and \`evaluated\` counts
only rules that were really evaluated); \`unsafeNumbers\` lists the places where the answer holds a number JSON cannot carry exactly. \`context\` is the answer's own (\`fromAnswer\`),
\`named\` the product the answer says the form belongs to. \`actions\` counts the platform's action rules, which this tool does not run.
\`template\` (with --template) is a starting point for the agreement file of \`fxg product-create --agreement\`: \`set\` names the required nodes that are still empty in this form, each null —
replace every null by the value you choose (a null left in is set as null, and the platform's own required rule then blocks the create); it lists nothing the platform did not mark required.
Nodes and values are the platform's own and unconverted (no units are interpreted).
Availability: registered and previewable; the request and the answer's reading are built from the page's code (grade B; the --category-id route is the picker's call with the
readings create-schema.mjs lists), verified offline against a fake platform, and have not been seen on the wire; this command has never run against the platform, and its HTTP
form is unverified.
Not verified: the request and answer on the wire; HTTP.
`;

function pickSource(opts) {
    const given = ['category-id', 'copy-id', 'product-id'].map((k) => [k, singleOption(opts[k], k)]).filter(([, value]) => value !== undefined);
    if (given.length !== 1) throw usageError('give exactly one of --category-id, --copy-id, --product-id');
    const [name, value] = given[0];
    const kind = { 'category-id': 'category', 'copy-id': 'copy', 'product-id': 'product' }[name];
    return { kind, id: checkId(value, `--${name}`) };
}

function parseNodeList(text) {
    if (text === undefined) return null;
    const ids = String(text).split(',').map((s) => s.trim()).filter(Boolean);
    if (ids.length === 0) throw usageError('--node needs at least one node id');
    if (ids.length > MAX_NODES) throw usageError(`--node names ${ids.length} nodes; at most ${MAX_NODES}`);
    if (new Set(ids).size !== ids.length) throw usageError('--node names the same node twice');
    return ids;
}

/** The context that asks for `source`'s form. */
export function contextFor(source, publishId) {
    if (source.kind === 'category') return categoryContext(source.id, publishId);
    if (source.kind === 'copy') return copyContext(source.id, publishId);
    return productContext(source.id, publishId);
}

/** The `model` that goes with the context's request: the category route's first fetch carries the picker's three-node model, a copy or a product none. */
export function modelFor(source) {
    return source.kind === 'category' ? categoryModel() : undefined;
}

const scalar = (v) => (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? v : (v === undefined ? null : `(${valueKind(v)})`));

/** The members of a node the projection names on their own; every other member the platform sent is its `config` (options, tips, …). */
const KNOWN_MEMBERS = new Set(['label', 'required', 'value', 'disabled', 'available', 'placeholder', 'error', 'actions', 'items', 'columns', 'rules']);
const MAX_CONFIG_BYTES = 20000;

/** The members of a node that are not named on their own, as the platform sent them — or, when they are large, which members there are and how big. */
export function nodeConfig(node) {
    const config = {};
    for (const key of Object.keys(node)) {
        if (!KNOWN_MEMBERS.has(key)) Object.defineProperty(config, key, { value: node[key], writable: true, enumerable: true, configurable: true });
    }
    const bytes = Buffer.byteLength(JSON.stringify(config));
    return bytes <= MAX_CONFIG_BYTES ? config : { truncated: true, members: Object.keys(config), bytes, note: `larger than ${MAX_CONFIG_BYTES} bytes: use --raw for the whole answer` };
}

/** A node in full: everything the projection leaves out, with the value as the platform sent it. */
function nodeDetail(id, node, values) {
    return {
        id, label: typeof node.label === 'string' ? node.label : null, required: node.required === true, available: node.available !== false,
        disabled: node.disabled === true, value: values.get(id) ?? null, valueKind: valueKind(values.get(id)),
        rules: Array.isArray(node.rules) ? node.rules : [],
        items: Array.isArray(node.items) ? node.items.map((c) => ({ id: c.id ?? null, label: typeof c.label === 'string' ? c.label : null, required: c.required === true, available: c.available !== false, value: valueKind(c.value) })) : [],
        columns: Array.isArray(node.columns) ? node.columns : [],
        actions: Array.isArray(node.actions) ? node.actions : [],
        members: Object.keys(node),
        config: nodeConfig(node),
    };
}

/**
 * The agreement file of \`fxg product-create\` to fill in for this form: the source it was read for, no mode (there is no default), and a null for every REQUIRED node that is still
 * empty — top-level nodes only (a required child or table cell is named in \`checks.violations\`). Nothing the platform did not mark required is listed.
 */
export function agreementTemplate(source, schema, values) {
    const set = {};
    for (const id of schema.order) {
        const node = schema.nodes.get(id);
        if (node.available === false || node.disabled === true || node.required !== true || !isEmptyRequired(values.get(id))) continue;
        Object.defineProperty(set, id, { value: null, writable: true, enumerable: true, configurable: true });
    }
    return {
        source: { [source.kind === 'category' ? 'category' : 'copy']: source.id },
        note: 'a template: give "mode" (draft or publish), and replace every null in "set" by the value you choose',
        set,
    };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const source = pickSource(opts);
    const wanted = parseNodeList(singleOption(opts.node, 'node', 'several nodes go in one comma-separated list'));
    if (opts.template && opts.raw) throw usageError('--template is a projection of the form; --raw hands the platform\'s answer on untouched: give one of them');
    if (opts.template && source.kind === 'product') throw usageError('--template is for the form of a category or of a copy (what a new product is filled in from), not for an existing product\'s form');
    const t = await makeTransport(site, opts, ctx);
    try {
        const now = (ctx.now ?? Date.now)();
        // The read needs no shop id for anything but the publish id; it is sent without the shop prefix the page's own has (PUBLISH_ID_NOTE: an open difference, evidence request E1a).
        const context = contextFor(source, newPublishId('', now));
        const what = `商品发布表单 (${source.kind} ${source.id})`;
        const json = await readJson(t, site, schemaRequest(site, context, modelFor(source)), { what, timeoutMs: FORM_TIMEOUT_MS });
        if (opts.raw) return { result: { site: site.id, command: 'product-schema', source, answer: json } };
        const schema = parseSchema(json, what, { requested: context });
        const values = initialValues(schema);
        const index = actionIndex(schema);
        const check = checkForm(schema, values, {});
        const named = namedProduct(schema);
        const unsafeNumbers = [
            ...schema.order.flatMap((id) => (schema.nodes.get(id).available === false ? [] : findUnsafeNumbers(submitNodeValue(schema.nodes.get(id), id, values.get(id)), id))),
            ...findUnsafeNumbers(schema.context, 'context'),
        ];
        const unknown = wanted === null ? [] : wanted.filter((id) => !schema.nodes.has(id));
        if (unknown.length > 0) throw usageError(`the form has no node ${unknown.map((s) => `"${s.slice(0, 40)}"`).join(', ')}`, `Its nodes: ${schema.order.slice(0, 60).join(', ')}${schema.order.length > 60 ? ', …' : ''}`);
        const rows = schema.order.map((id) => nodeRow(id, schema.nodes.get(id), values, index));
        const listed = wanted !== null ? wanted.map((id) => nodeDetail(id, schema.nodes.get(id), values))
            : (opts['required-only'] ? rows.filter((r) => r.required) : rows);
        const typeCounts = {};
        for (const a of schema.actions) typeCounts[typeof a.type === 'string' ? a.type : '(none)'] = (typeCounts[typeof a.type === 'string' ? a.type : '(none)'] ?? 0) + 1;
        return {
            result: {
                site: site.id, command: 'product-schema', source,
                evidence: source.kind === 'category'
                    ? { grade: 'B', note: `the request is the category picker's own call for a normal goods type, read from the page's code, with readings the code leaves open (the picture entry of its model, URL-derived context keys, auction-type shops: create-schema.mjs); nothing of it or of its answer has been seen on the wire; ${PUBLISH_ID_NOTE}` }
                    : { grade: 'B', note: `the request is derived from the page's code; nothing of it or of its answer has been seen on the wire; ${PUBLISH_ID_NOTE}` },
                // the ANSWER's context only: a context that was merely asked for is not shown as if the platform had sent it
                context: schema.contextFromAnswer ? {
                    fromAnswer: true, keys: Object.keys(schema.context), categoryId: scalar(schema.context.category_id), productId: scalar(schema.context.product_id),
                    operationType: scalar(schema.context.operation_type), modelType: scalar(schema.context.model_type),
                } : { fromAnswer: false, keys: [], categoryId: null, productId: null, operationType: null, modelType: null },
                named: { product: named.id, by: named.by, conflict: named.conflict, unreadable: named.unreadable },
                global: { keys: schema.global === null ? [] : Object.keys(schema.global), editSignInfo: schema.global !== null && schema.global.edit_sign_info !== undefined },
                counts: {
                    nodes: rows.length, available: rows.filter((r) => r.available).length, required: rows.filter((r) => r.required && r.available).length,
                    requiredEmpty: check.issues.filter((i) => i.kind === 'required').length,
                    withRules: rows.filter((r) => r.rules.length > 0).length, withPlatformError: rows.filter((r) => r.platformError !== null).length,
                },
                actions: { total: schema.actions.length, byType: typeCounts, onLoad: index.init.length, refetch: index.refetch.length },
                notification: schema.notification !== null,
                checks: { evaluated: check.checked, violations: check.issues.map((i) => i.message), notEvaluated: check.skipped, unsafeNumbers },
                shown: wanted !== null ? 'nodes named by --node, in full' : (opts['required-only'] ? 'required nodes only' : 'every node'),
                ...(opts.template ? { template: agreementTemplate(source, schema, values) } : {}),
                nodes: listed,
            },
        };
    } finally {
        t.close();
    }
}
