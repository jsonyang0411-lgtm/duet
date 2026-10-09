// `fxg product-edit` (registration-ready; NOT run against the platform — see AVAILABILITY): change values of an EXISTING 抖店 product through the same publish form
// the platform serves for creating one — title, pictures, attributes, SKU rows, freight template, delivery and after-sale settings, whatever nodes the form has —
// and save it as a draft version or submit it. MODULE-MAP FX-03 (商品维护: 编辑). A preview unless --execute. A BONUS of the create loop: the protocol is the same, so
// this is the create command's twin for one product that exists; it is not one of the loop's required commands and is registered only if the main agent wants it.
//
// AVAILABILITY, said plainly: (1) registered-ready and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only
// in shapes the page's code shows; (3) real execution: NOT authorized; (4) never executed on the platform, never read back there.
//
// EVIDENCE GRADE B, all of it from the page's code (create-schema.mjs holds the account and the known differences from the page's own request; create-signature.mjs the
// request_extra field): the 商品发布 page in its EDIT mode (/ffa/g/create?product_id=<id>) reads the form with POST /product/tproduct/getSchema { context: { feature, product_id } }
// and submits with
//   POST /product/tproduct/editWithSchema?check_status=<1|2>   JSON — 50445.5912e03a.js raw offset 8821: `Object.assign({product_id:e,schema:t},d(t),r,n)`, i.e. the create body with
//   `product_id` in front (`saveGoods` sends check_status 1, `publishGoods` 2; both use `editWithSchema` when the form's product_id node holds a value: raw offsets 27675 / 28614).
// What the two check_status values do to a product that is ON SALE is not in the store (the platform's own 新版本 / 审核 flow): draft saves an edit that is not live, publish
// submits it, and the platform's answer and the product's status say the rest. This command reads neither status; it reads the form.
//
// State, guard and read-back. The form of the product is read first (`fxg product-schema --product-id`'s read). `current` is the canonical JSON of the values at the paths you
// set (a place the form has no value at is shown as "(absent)": absent is not null); `desired` the same for your values; if they already agree the target is NO_CHANGE_NEEDED
// and nothing is sent. `--from <path>=<json>` (or "from" in the agreement file) names the values you approved as CURRENT for EVERY path you set: if the form no longer reads them
// the target is STATE_CONFLICT and nothing is sent — checked once with the plan and once more from a fresh read just before the send.
// An edit submits the WHOLE form, so that fresh read (made with or without --from) is also compared with the plan for every node the request carries (kind and digest, never
// values) and for the places you change: if anything moved since the plan was read — somebody else edited the product meanwhile — sending would overwrite it, so nothing is sent
// (STATE_CONFLICT); the same read serves the --from guard, so it is one read, not two. After the write the form is read again by the same
// product id and it must (1) NAME that product — data.context.product_id or the form's own product_id node, as the ANSWER carries it (an answer that names none, or another
// product, confirms nothing: ACCEPTED_UNVERIFIED), (2) show every path you set as requested, and (3) show every other node the request sent UNCHANGED (kind and digest, never
// values; a node that moved is CHANGED_WITH_SIDE_EFFECT, except the nodes the form's own action rules can change because of what you set, which are only reported).
// VERIFIED_SUCCESS means all three. The run's `restore` is the previous values as canonical JSON text, and `undo.spec` in the result is a ready agreement (paths → the previous
// values, with the new ones as the approved current) that writes those values back with this same command — offered only where a write may have changed the form (the run's
// restore names the product); a preview shows what it would be as `undo.ifApplied`. It is NOT a restore of the product: a place that had no value cannot be
// removed by this command (it is listed in `undo.cannotRestore`), and the platform's own version / review state is not restored (writing the values back in publish mode is
// another submission for review).
//
// The endpoint is chosen as the page chooses it: by the form's own product_id node. A served form whose product_id node names ANOTHER product than --product-id is a blocker
// (never sent); one whose node is empty is a warning (the page would create there; this command sends editWithSchema for the product you named).
//
// What is not covered — the create command's list, unchanged: the platform's action rules are listed but not run; the page's pre-submit steps (decoration, size chart);
// image upload in this command (`fxg product-image-upload` uploads local files and returns the URLs a picture node holds); the anti-simulated-click check; a verification challenge is a wall (76). `--with-request-extra` adds the page's request_extra (OFF by default; handoff D-1).
// Not verified: the request and the answer on the wire.

import { usageError } from '../../errors.mjs';
import { readJson, schemaMismatch } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import {
    APPID_TYPE_READING, BUTTON_MAPPING_INFERENCE, CHECK_STATUS, EDIT_PATH, FORM_TIMEOUT_MS, QUERY_DEFAULTS, applySets, bodyOutline, canonical, editBody, editRequest, exactBody, initialValues, namedProduct, newPublishId,
    parseSchema, productContext, readShopId, schemaRequest, valueKind, watchReadBack,
} from './create-schema.mjs';
import { MAX_SETS, MODES, agreementOption, assertNoOverlap, checkId, parseSetFlag, readCreateSpec, singleOption } from './create-spec.mjs';
import { prepareSubmission, valueAt } from './create-submission.mjs';

export const MAX_TARGETS = 1;
const NOT_CONFIRMED = '(the re-read does not confirm it is this product\'s form)';
/** How a place that has no value reads in `current` / `desired` / `restore`: absent is not null, and JSON text has no way to say it. */
const ABSENT = '(absent)';

// The options that take ONE value are lists for the parser (a repeated one would otherwise silently keep only the last); `singleOption` refuses a repeat.
export const options = {
    'product-id': { type: 'list' }, mode: { type: 'list' }, agreement: { type: 'list' }, spec: { type: 'list' }, set: { type: 'list' }, from: { type: 'list' }, 'with-request-extra': { type: 'boolean' },
    ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg product-edit — change values of an existing product through its publish form, as a draft version or submitted (WRITE: a preview unless --execute)

  --product-id <id>    the product (digits), here or as "source": {"product": "<id>"} in the agreement file
  --mode draft|publish draft = the page's saveGoods (check_status 1, 保存草稿); publish = its publishGoods (check_status 2, 发布商品). That these are what the two buttons do is inferred
                       from the function and event names: no capture shows the click. Required: no default.
  --agreement <file>   the written agreement, JSON: { "source": {"product": "<id>"}, "mode": "draft|publish", "set": { "<node or path>": <JSON value>, … },
                       "from": { "<the same paths>": <the values you approved as current> }, "note": "…" } (unknown or repeated keys are refused).
                       (--spec is the same option under its earlier name.)
  --set <path>=<json>  one value to change, repeatable (a text value needs its quotes: --set 'title="…"'); at least one is required (with the agreement file, both count)
  --from <path>=<json> the value you approved as CURRENT for a path you set, repeatable: give it for EVERY --set path or for none. A product whose form no longer
                       reads it is not written (STATE_CONFLICT).
  --with-request-extra send the page's request_extra field (an integrity value the page's code computes; OFF by default — this tool does not imitate the page's client-side
                       tokens unless asked; whether the platform requires it is not known)
${WRITE_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}                       (a write takes the page transport only: --transport http is a usage error, and DY_TRANSPORT does not apply to writes)
  --out <file>         write the JSON result to a file

What a run does: reads the shop id and the product's publish form (POST /product/tproduct/getSchema, the page's edit context — the page's own request for a form; this tool
creates nothing with it, and whether the platform records a publish session for it is not known), puts your values in, checks the result with the page's own rules (required
fields; min, max, precision, max_length, min_length, reg_exp, array_min_length, … on nodes, on the children of a map value and on table columns — a rule that needs the platform's
expression engine, or that sits on the children of a list value, is listed as not evaluated, never as passed) and builds the request the page's save / publish button is derived
from, for a product that exists (POST /product/tproduct/editWithSchema?check_status=<1|2>, JSON; known differences from the page's own request are in the result's
edit.differences). The EXACT body of that request is in the result's edit.requestBody (the shop id, wherever it stands — in the page's publish id or another text, in a key, or as a number of its own —,
the signature and the session values are hidden; nothing else is changed) — the shared \`request\` field carries only an outline of it, because it masks every run of six or more digits. A number above 2^53 in the served form
blocks the edit (JSON would send another one). Without --execute it prints all of that — current and requested values side by side — and sends nothing (a preview makes reads only).
An edit submits the WHOLE form, so the form is read once more right before the send and nothing is sent when the values you change, or any other node the request carries,
no longer read as they did when the run planned it (somebody else changed the product meanwhile): sending it would overwrite that change (STATE_CONFLICT).
With --execute it sends the edit ONCE (never retried), then reads the form back by the same product id and checks: that the form names that product, that every value you set reads as
requested, and that every other node the request sent reads unchanged (a node that moved is CHANGED_WITH_SIDE_EFFECT). The tool adds no gate.
An edit whose values already read as requested is NO_CHANGE_NEEDED. A blocked edit (a node the form does not have, hidden or disabled; a required field left empty; a value that
breaks a rule of a node or table cell you changed; a form that names another product) is never sent. The run's restore holds the previous values, and \`undo\` in the result is a spec
that writes them back with this command (undo.spec exists only where a write may have changed the form; a preview shows what it would be as undo.ifApplied) — the values in the
form only: a place that had no value cannot be removed (undo.cannotRestore), and the platform's version / review
state is not restored (writing back in publish mode is another submission for review).
What draft and publish do to a product that is on sale is the platform's (新版本 / 审核): this command reads the form, not the product's status.
Outcomes: VERIFIED_SUCCESS = the platform acknowledged the edit and a re-read of a form that names the product shows your values and the unset nodes unchanged;
CHANGED_WITH_SIDE_EFFECT = your values are there but other nodes moved; ACCEPTED_UNVERIFIED / OBSERVED_DESIRED_STATE / INDETERMINATE = read the product before acting again;
FAILED = the platform said no, in its own words; STATE_CONFLICT = the approved current values no longer hold, or the product's form changed since this run read it. Not covered: the platform's
action rules are listed but not run; the page's decoration / size-chart steps; image upload in this command (a picture is given as the values the form holds — \`fxg product-image-upload\`
uploads local files and returns the URLs a pic node holds as a list of { url }; or read another product's with \`fxg product-schema --product-id <id> --node pic\`); video is not driven.
Availability: registered and previewable; execution path verified offline against a fake platform; the requests are built from the page's code (grade B) and have not been seen on
the wire; real execution is not authorized and this command has never run against the platform.
Not verified: every request and answer on the wire; whether the platform accepts the request without, or with, request_extra.
`;

/** Every usage error of a run is raised here, before the transport exists. */
export function readEditRequest(opts) {
    const { file: specFile, flag: specFlag } = agreementOption(opts);
    const spec = specFile !== undefined ? readCreateSpec(specFile, { sourceKinds: ['product'], allowFrom: true, flag: specFlag }) : { source: null, mode: null, sets: [], froms: [], note: null };
    let source = spec.source;
    const flagProduct = singleOption(opts['product-id'], 'product-id');
    if (flagProduct !== undefined) {
        if (source !== null) throw usageError('the product is given twice (--product-id and "source" in the agreement file)');
        source = { kind: 'product', id: checkId(flagProduct, '--product-id') };
    }
    if (source === null) throw usageError('give the product: --product-id <id> (or a "source" in the agreement file)');
    const flagMode = singleOption(opts.mode, 'mode');
    if (flagMode !== undefined && spec.mode !== null) throw usageError('the mode is given twice (--mode and "mode" in the agreement file)');
    const mode = flagMode ?? spec.mode;
    if (mode === null || mode === undefined) throw usageError('give --mode draft or --mode publish (or "mode" in the agreement file): there is no default');
    if (!Object.hasOwn(MODES, mode)) throw usageError(`--mode must be "draft" or "publish" (got "${String(mode).slice(0, 30)}")`);
    const sets = [...spec.sets, ...(opts.set ?? []).map((text) => parseSetFlag(text, '--set'))];
    if (sets.length === 0) throw usageError('give at least one value to change: --set <path>=<json> (or a "set" in the agreement file)');
    if (sets.length > MAX_SETS) throw usageError(`${sets.length} values to set; at most ${MAX_SETS}`);
    assertNoOverlap(sets);
    const froms = [...spec.froms, ...(opts.from ?? []).map((text) => parseSetFlag(text, '--from'))];
    assertNoOverlap(froms);
    for (const f of froms) if (!sets.some((s) => s.path === f.path)) throw usageError(`--from ${f.path.slice(0, 60)}: it is not a path that is set`);
    if (froms.length > 0 && froms.length !== sets.length) throw usageError(`--from is given for ${froms.length} of the ${sets.length} paths that are set: give it for every path or for none`);
    return { source, mode, sets, froms, note: spec.note, withRequestExtra: opts['with-request-extra'] === true };
}

/**
 * The canonical JSON text of { path: value } for `paths` read from `values`, keys sorted. A place that has NO value shows as (absent) — not as null: `--set x=null` on a
 * place with no value is a change (a null is a value), and a restore of one cannot be claimed.
 */
function pathsText(paths, read) {
    const entries = paths.map((p) => [p.path, read(p)]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([path, value]) => `${JSON.stringify(path)}:${value === undefined ? ABSENT : canonical(value)}`).join(',')}}`;
}

/** One product's edit form through `t`: the schema, and whether the ANSWER names that product (never: what was asked for). Another product is SCHEMA_MISMATCH. */
async function readProduct(t, site, id, publishId) {
    const context = productContext(id, publishId);
    const what = `商品 ${id} 的发布表单`;
    const schema = parseSchema(await readJson(t, site, schemaRequest(site, context), { what, timeoutMs: FORM_TIMEOUT_MS }), what, { requested: context });
    const named = namedProduct(schema);
    if (named.conflict !== null) throw schemaMismatch(what, named.conflict);
    if (named.id !== null && named.id !== id) throw schemaMismatch(what, 'the answer names another product than the one asked for');
    return { schema, confirmed: named.id === id, named };
}

/** The answer of editWithSchema as the base attributes it: one target, acknowledged unless the answer names another product. */
function parseEditAnswer(data, { expectedIds, contract }) {
    const anomalies = [];
    const raw = data?.product_id;
    if (raw !== undefined && raw !== null && raw !== '' && raw !== 0 && raw !== '0') {
        if (typeof raw === 'number' && !Number.isSafeInteger(raw)) anomalies.push('the edit answer names a product by a number too large to be read exactly');
        else if (String(raw) !== expectedIds[0]) anomalies.push('the edit answer names another product than the one that was edited');
    }
    return {
        reportedErrorCount: null, attributedFailures: 0, unattributedFailureCount: 0, unattributedMessages: [], notices: [], hasExplicitFailure: false,
        hasUnattributedError: false, failuresById: new Map(), acknowledgedIds: new Set(expectedIds.map(String)), listPresent: false,
        listEnumerates: false, contract, expectedIds: expectedIds.map(String), missingIds: [], extraIds: [], duplicateIds: [], anomalies, trustworthy: anomalies.length === 0,
    };
}

/** What a run works out before anything is sent: pure. */
export function buildEdit({ schema, req, shopId, productId }) {
    const original = initialValues(schema);
    const prepared = prepareSubmission({ schema, req, shopId });
    const checkStatus = CHECK_STATUS[req.mode];
    const { signature, values } = prepared;
    const blockers = [...prepared.blockers];
    const warnings = [...prepared.warnings];
    // The page picks the endpoint by the form's product_id node (`t ? editWithSchema : addWithSchema`), so what that node says about whose form this is matters.
    const node = values.get('product_id');
    if (node) {
        if (typeof node === 'number' && !Number.isSafeInteger(node)) warnings.push('the form\'s product_id node holds a number too large to be read exactly, so it could not be compared with --product-id');
        else if (String(node) !== productId) blockers.push('the form served for this product carries a product_id node that names ANOTHER product than --product-id: this is not the form of the product you named, so nothing is sent');
    } else {
        warnings.push('the served form\'s product_id node is empty: the page chooses editWithSchema or addWithSchema by that node\'s value (a create would follow there); this command sends editWithSchema for the product you named');
    }
    const body = req.withRequestExtra === true && signature === null
        ? null
        : editBody({ productId, schema, values, checkStatus, requestExtra: signature === null ? undefined : signature.extra, model: prepared.model });
    const current = pathsText(req.sets, (p) => valueAt(original, p.segments));
    const desired = pathsText(req.sets, (p) => p.value);
    return { ...prepared, blockers, warnings, original, checkStatus, body, current, desired, noChange: current === desired };
}

const DIFFERENCES = [
    'the page\'s pre-submit steps are not run (decoration generation, size-chart template, height-weight chart)',
    'the page\'s request class adds __token / _lid to the query and the body and X-TT-From-* headers; this request has none of them (the transport adds the page SDK\'s signature and the anti-forgery header)',
    'the page\'s action engine is not run: what the platform\'s action rules would have computed after a change is not computed',
    'the page also spreads publishStore.getExtraParams() (the form provider\'s publishExtraParams prop, set by a page container whose chunk is not in the local store) into the body; this body has none',
    'key order of the body and the context is this tool\'s reading of the page\'s code',
    APPID_TYPE_READING,
];

/** Said once on stderr when a run may have changed the form: the run's `restore` is the previous VALUES, not the product's earlier version (see `undo.what`). */
const RESTORE_SCOPE_NOTE = 'note: the run\'s restore holds the previous VALUES of the paths you set, not an earlier version of the product: the platform\'s version and review state are not restored '
    + '(writing the values back in publish mode is another submission for review); see undo.what';

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const req = readEditRequest(opts); // every usage error is raised here, before the transport exists
    const productId = req.source.id;
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const shopId = await readShopId(t, site);
        const publishId = newPublishId(shopId, (ctx.now ?? Date.now)());
        const { schema } = await readProduct(t, site, productId, publishId);
        const built = buildEdit({ schema, req, shopId, productId });
        // what each place held before: undefined stays undefined (absent is not null)
        const previous = Object.fromEntries(req.sets.map((s) => [s.path, valueAt(built.original, s.segments)]));
        const fieldsWatched = [...built.watch.watchFields, ...built.watch.expectFields];
        const readBack = { confirmed: null, named: null, weak: null };

        const warn = built.warnings;
        for (const line of warn.slice(0, 10)) ctx.note?.(`warning: ${line}`);
        if (warn.length > 10) ctx.note?.(`warning: … ${warn.length - 10} more in the result (edit.warnings)`);

        // The form is read again immediately before the send (by the approved-value guard, when there is one, and by the pre-send check either way): one read serves both.
        let recheck = null;
        const freshForm = async () => {
            const again = await readProduct(t, site, productId, publishId);
            return { schema: again.schema, values: initialValues(again.schema) };
        };
        const plan = {
            id: productId, current: built.current, desired: built.desired, noChange: built.noChange && built.blockers.length === 0,
            blocked: built.blockers,
            previewDetail: built.blockers.length > 0
                ? `blocked (${built.blockers.slice(0, 5).join('; ')}${built.blockers.length > 5 ? `; … ${built.blockers.length - 5} more` : ''}); nothing would be sent for it`
                : `${req.mode === 'draft' ? 'save a draft version' : 'submit'} of this product with ${req.sets.length} value(s) changed: the form has ${schema.order.length} nodes`,
            watched: built.watch.watched,
            ...(req.froms.length > 0 ? {
                approvedCurrent: pathsText(req.froms, (p) => p.value),
                conflictCheck: async () => {
                    recheck = await freshForm();
                    return pathsText(req.sets, (p) => valueAt(recheck.values, p.segments));
                },
            } : {}),
        };

        const result = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'product_id', endpointName: EDIT_PATH, attempts: () => writeAttempts(t), maxTargets: MAX_TARGETS,
            parse: parseEditAnswer,
            watchFields: built.watch.watchFields, expectFields: built.watch.expectFields,
            readValue: (row) => (row === null ? null : (row.confirmed ? pathsText(req.sets, (p) => valueAt(row.values, p.segments)) : NOT_CONFIRMED)),
            // An edit submits the WHOLE form, so a node somebody else changed since this run read the form would be overwritten by the copy this run holds: the form is read once
            // more right before the send and every node the request carries must still read as it did (kind and digest, never values), and so must the places being changed.
            preSendCheck: async () => {
                const again = recheck ?? await freshForm();
                recheck = null;
                const now = pathsText(req.sets, (p) => valueAt(again.values, p.segments));
                if (now !== built.current) {
                    return { reason: 'the values you are changing read differently now than when this run read the form (somebody changed them meanwhile); nothing was sent — run it again to plan from the current form' };
                }
                // the same values as the plan's, with your changes put in (the places you set are masked in both, and a place you ADD exists only after it is put in)
                const applied = initialValues(again.schema);
                const { problems } = applySets(again.schema, applied, req.sets);
                if (problems.length > 0) {
                    return { reason: `the form as it reads now no longer accepts the change (${problems[0].slice(0, 160)}${problems.length > 1 ? `; … ${problems.length - 1} more` : ''}); nothing was sent — run it again to plan from the current form` };
                }
                const fresh = watchReadBack(again.schema, applied, req.sets, fieldsWatched);
                const moved = fieldsWatched.filter((f) => fresh[f] !== built.watch.watched[f]);
                if (moved.length > 0) {
                    return {
                        reason: `the form of the product changed since this run read it (${moved.slice(0, 8).join(', ')}${moved.length > 8 ? `, … ${moved.length - 8} more` : ''}): the edit submits the whole form, `
                            + 'so sending it would overwrite that change; nothing was sent — run it again to plan from the current form',
                    };
                }
                return null;
            },
            describeRequest: () => ({ method: 'POST', path: EDIT_PATH, query: { check_status: String(built.checkStatus), ...QUERY_DEFAULTS }, body: bodyOutline(built.body, 'edit.requestBody') }),
            send: () => sendWrite(t, site, editRequest(site, { checkStatus: built.checkStatus, body: built.body }), { timeoutMs: FORM_TIMEOUT_MS }),
            verify: async () => {
                const back = await readProduct(t, site, productId, publishId);
                const storedValues = initialValues(back.schema);
                Object.assign(readBack, { confirmed: back.confirmed, named: back.named.by, weak: back.confirmed && back.named.by === 'context' });
                if (readBack.weak) {
                    ctx.note?.('note: the re-read form names the product only through the answer\'s own context (the form\'s product_id node did not): the platform may simply echo the context it was asked for, '
                        + 'so that naming is weak evidence of whose form it is; the values that were compared are what carries the verdict');
                }
                return new Map([[productId, { confirmed: back.confirmed, values: storedValues, ...watchReadBack(back.schema, storedValues, req.sets, fieldsWatched) }]]);
            },
        });
        const restorable = req.sets.filter((s) => previous[s.path] !== undefined);
        const cannotRestore = req.sets.filter((s) => previous[s.path] === undefined).map((s) => ({
            path: s.path, why: 'the form had no value there before (absent, which is not the same as null): this command can set a value but cannot remove one',
        }));
        const undoSpec = restorable.length === 0 ? null : {
            source: { product: productId }, mode: req.mode,
            set: Object.fromEntries(restorable.map((s) => [s.path, previous[s.path]])), from: Object.fromEntries(restorable.map((s) => [s.path, s.value])),
        };
        // `spec` is offered only where a write may have changed the form (the run's restore names the product); a preview shows what the spec WOULD be (`ifApplied`).
        const mayHaveChanged = result.restore.some((r) => r.targetId === productId);
        if (mayHaveChanged) ctx.note?.(RESTORE_SCOPE_NOTE);
        return finishWrite({
            site, command: 'product-edit', execute: opts.execute, run: result, ctx,
            extra: {
                edit: {
                    productId, mode: req.mode, checkStatus: built.checkStatus, note: req.note,
                    form: { nodes: schema.order.length, checkedRules: built.checked, pageTypesChecked: built.typesChecked, droppedMembers: built.dropped },
                    changes: req.sets.map((s) => ({
                        path: s.path, from: previous[s.path] === undefined ? null : previous[s.path], fromAbsent: previous[s.path] === undefined, to: s.value, valueKind: valueKind(s.value),
                        unchanged: previous[s.path] !== undefined && canonical(previous[s.path]) === canonical(s.value),
                    })),
                    blockers: built.blockers, warnings: built.warnings, notEvaluated: built.skipped.slice(0, 100),
                    signature: built.signature === null ? null : { key: built.signature.key, rounds: built.signature.rounds, degraded: built.signature.degraded },
                    withRequestExtra: req.withRequestExtra,
                    compared: { setValues: req.sets.length, unsetNodesWatched: built.watch.watchFields.length, expectedToMove: built.watch.expectFields.map((f) => f.slice('node:'.length)) },
                    readBack,
                    // EXACTLY what is (a run) or would be (a preview) sent, except the signature, the session values and the shop id (see exactBody); null when nothing can be built
                    requestBody: built.body === null ? null : exactBody(built.body, { shopId }),
                    differences: DIFFERENCES,
                },
                undo: {
                    what: 'a spec that writes the previous values back through the form with this same command (its "from" is what this edit sets, so a form that changed meanwhile is not overwritten). '
                        + 'It is not a restore of the product: the platform\'s version and review state are not restored, and writing back in publish mode is another submission for review.',
                    spec: mayHaveChanged ? undoSpec : null,
                    ...(opts.execute ? {} : { ifApplied: undoSpec }),
                    cannotRestore,
                },
                gradeB: `the requests are derived from the page's own code; none has been compared with one captured on the wire; ${BUTTON_MAPPING_INFERENCE}`,
            },
        });
    } finally {
        t.close();
    }
}
