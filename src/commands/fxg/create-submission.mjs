// What both submit commands (`fxg product-create`, `fxg product-edit`) work out from the form and the request before anything is sent — pure, no request:
// the values with the operator's changes put in, every check the page's own rules allow, and the warnings about what this tool does not do. A helper, not a
// command: no options / help / run, so it is never registered. The evidence behind each piece is in create-schema.mjs, create-signature.mjs and create-types.mjs.

import { requestExtra } from './create-signature.mjs';
import {
    actionIndex, applySets, buildWatch, checkForm, findUnsafeNumbers, initialValues, sameValue, shortValue, submitModel, submitNodeValue,
} from './create-schema.mjs';
import { checkPageTypes } from './create-types.mjs';

/** A value at a path inside the values Map (a node's value, then members / elements), or undefined. */
export function valueAt(values, segments) {
    let cur = values.get(segments[0]);
    for (const seg of segments.slice(1)) {
        if (Array.isArray(cur)) cur = cur[typeof seg === 'number' ? seg : Number(seg)];
        else if (cur !== null && typeof cur === 'object') cur = Object.hasOwn(cur, String(seg)) ? cur[String(seg)] : undefined;
        else return undefined;
    }
    return cur;
}

/** The page's own steps before a submit that this command does not run, judged from the schema as served (see the header). */
export function pageStepWarnings(schema, values, draft) {
    const out = [];
    const decor = values.get('decorate');
    const uriNode = schema.nodes.get('detail_prettify_uri');
    if (uriNode !== undefined && uriNode.available !== false) {
        const uri = values.get('detail_prettify_uri');
        const snapshotSame = decor !== null && typeof decor === 'object' && sameValue(decor.instance_map, decor.instance_map_snapshot);
        if (!(uri && snapshotSame && values.get('description'))) {
            out.push(`the page would first generate the detail decoration (POST /product/prettify/formatPrettifyForProduct${draft ? ' or clear it' : ''}) before it submits: this command does not, so detail_prettify_uri / description are sent as served`);
        }
    }
    const chart = values.get('height_weight_chart');
    if (schema.nodes.get('height_weight_chart')?.available !== false && chart !== null && typeof chart === 'object' && Object.keys(chart).length > 0) {
        out.push('the page normalises height_weight_chart before it submits (drops blank rows and columns): this command sends it as served');
    }
    const size = values.get('size_chart_form');
    if (schema.nodes.get('size_chart_form')?.available !== false && size !== null && typeof size === 'object' && size.is_open === true) {
        out.push('the page saves the size chart as a template (size_info_template_id) before a draft is saved: this command does not');
    }
    return out;
}

/** What the platform's own action rules say about the values that were set, and about the form load. */
export function actionWarnings(schema, changed) {
    const index = actionIndex(schema);
    const out = [];
    for (const head of changed) {
        const dependents = index.depends.get(head) ?? [];
        if (dependents.length > 0) {
            const types = [...new Set(dependents.map((a) => a.type ?? '?'))].join('/');
            out.push(`changing "${head}" runs ${dependents.length} of the platform's action rules in the page (${types}; ids ${dependents.slice(0, 5).map((a) => a.id ?? '?').join(', ')}${dependents.length > 5 ? ', …' : ''}): they are NOT run here`);
        }
    }
    if (index.init.length > 0) out.push(`${index.init.length} action rule(s) run when the page loads the form (initial computations): they are NOT run here`);
    if (index.refetch.length > 0) out.push(`${index.refetch.length} refetch action(s) can make the page ask for a new form after a change: not run here`);
    return out;
}

/** The server's own error text on nodes, as warnings. */
export function platformErrorWarnings(schema) {
    const out = [];
    for (const id of schema.order) {
        const node = schema.nodes.get(id);
        const e = node.error;
        const text = typeof e === 'string' ? e : (Array.isArray(e) ? e[0] : null);
        if (typeof text === 'string' && text !== '') out.push(`node "${id}" carries the platform's own error text: ${shortValue(text, 100)}`);
    }
    return out;
}

const MAX_UNSAFE_LISTED = 5;

/**
 * A write is never built from a value the platform served that JSON cannot carry exactly (a whole number above 2^53, rounded when parsed, or one that is not finite): sending
 * it back would send ANOTHER number than the platform's own. `values` are the form's values with the operator's sets in (the operator's own numbers were checked when they
 * were read, so what is found here came from the platform); the context goes back as well. One blocker per place, paths only.
 */
export function unsafeNumberBlockers(schema, values) {
    const found = [];
    for (const id of schema.order) {
        const node = schema.nodes.get(id);
        if (node.available === false) continue;
        found.push(...findUnsafeNumbers(submitNodeValue(node, id, values.get(id)), id));
    }
    found.push(...findUnsafeNumbers(schema.context, 'context'));
    const out = found.slice(0, MAX_UNSAFE_LISTED).map((path) => `${path}: the platform served a number that JSON cannot carry exactly (above 2^53, or not finite); sending it back would send another number, so it is never sent — give that value yourself, as text if it is an id`);
    if (found.length > MAX_UNSAFE_LISTED) out.push(`… ${found.length - MAX_UNSAFE_LISTED} more number(s) like that in the form`);
    return out;
}

/**
 * The submission a run would make, before the body: the values with the operator's sets applied, every blocker and warning, the page's request_extra when it was asked for
 * (`req.withRequestExtra`), what the write is checked against at read-back (`watch`, see buildWatch; `expectMoves` are node ids whose change is expected), and what the page
 * would have dropped from the values (`dropped`). `req` carries `sets`, `mode` ('draft' | 'publish') and `withRequestExtra`. A blocker is a reason this submission is never
 * sent; a warning is something to know.
 */
export function prepareSubmission({ schema, req, shopId, expectMoves = [] }) {
    const values = initialValues(schema);
    const before = initialValues(schema);
    const { problems, changed } = applySets(schema, values, req.sets);
    const check = checkForm(schema, values, { changed, sets: req.sets });
    const types = checkPageTypes(values, changed);
    const dropped = [];
    const model = submitModel(schema, values, { dropped });
    const blockers = [...problems, ...check.blockers, ...unsafeNumberBlockers(schema, values)];
    const warnings = [...check.warnings, ...types.warnings, ...actionWarnings(schema, changed), ...pageStepWarnings(schema, values, req.mode === 'draft'), ...platformErrorWarnings(schema)];
    let signature = null;
    if (req.withRequestExtra !== true) {
        warnings.push('the request goes without the page\'s request_extra field: this tool does not compute that integrity value unless --with-request-extra is given; whether the platform requires it is not known, and its answer says');
    } else {
        try {
            signature = requestExtra({ shopId, global: schema.global });
            if (signature.degraded) warnings.push('the form carried no edit_sign_info: request_extra is computed from the shop id alone, as the page does in that case');
        } catch (err) {
            blockers.push(`request_extra cannot be made: ${err.message}`);
        }
    }
    // absent is not null: where the served form holds NO value, an explicit null is a value the page would not send, and a re-read that shows no value cannot confirm it
    for (const s of req.sets) {
        if (s.value === null && schema.nodes.has(s.segments[0]) && valueAt(before, s.segments) === undefined) {
            warnings.push(`${s.path}: the served form holds no value there (absent is not null), so setting null sends a value the page would not send, and a re-read that shows no value cannot confirm it: this can end ACCEPTED_UNVERIFIED at best`);
        }
    }
    const watch = buildWatch(schema, values, req.sets, { changed, expect: expectMoves });
    return { values, model, changed, blockers, warnings, skipped: check.skipped, checked: check.checked, typesChecked: types.checked, signature, dropped, watch };
}
