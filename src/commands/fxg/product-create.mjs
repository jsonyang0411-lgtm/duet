// `fxg product-create` (registration-ready; NOT run against the platform — see AVAILABILITY): create a 抖店 product the way the 商品发布 page does —
// from a copy of an existing product or as a fresh product in one category — as a draft (保存草稿) or published (发布商品).
// MODULE-MAP FX-03 (商品维护: 创建). A preview unless --execute.
//
// AVAILABILITY, said plainly (docs/HANDOFF conventions):
//   1. registered and previewable — yes once registered: options, help, and a preview that reads and prints the request all work offline.
//   2. execution path implemented and verified OFFLINE — yes, against a fake platform that answers only in the shapes described in create-schema.mjs
//      (identity, getSchema, addWithSchema, read-back). Every request is derived from the page's own code (grade B; the --category-id route is the category picker's own call
//      for a normal goods type, with the readings create-schema.mjs lists: the picture entry of its model, URL-derived context keys, auction-type shops); no capture holds any of them.
//   3. real execution authorized — NO. 4. really executed and independently read back — NO.
//
// The request and its evidence are one story, told in create-schema.mjs (the schema protocol, with the known differences from the page's own request) and
// create-signature.mjs (request_extra). In short:
//   reads   GET  /shopuser/cb/price/shopInfo         the shop id (kept in memory: it goes into the page's publish id and, with --with-request-extra, the signature)
//           POST /product/tproduct/getSchema         the form the platform serves for the source (a category, or a copy of a product) — the page's own request for a form
//   write   POST /product/tproduct/addWithSchema?check_status=<1|2>   JSON — the form's model with the operator's values put in, the context, session, and — only with
//           --with-request-extra — the page's request_extra; derived from what `saveGoods` (1) / `publishGoods` (2) send. Sent ONCE, never retried.
//   read    POST /product/tproduct/getSchema         by the product id the write answered with: the form of the stored product (the page's edit URL)
// What the result shows of the request: the shared `request` field carries an OUTLINE (it masks every run of six or more digits, which would print a form with its ids and picture
// identifiers unreadable and a request that is not the one that is sent); the EXACT body is `create.requestBody` — the same JSON that is sent, except that the shop id (wherever it stands: in a text such as the page's
// publish id, in a key, or as a number of its own), the signature and the values of the form's `session` are hidden. `create.readBack` says how the re-read named the product (`named`: both, node, context) and `weak`.
//
// The written agreement is `--agreement <file>` (`--spec` is the same option under its earlier name): { source, mode, set, note } — see create-spec.mjs. It is what the operator
// approved: what to create, in which mode, and which values the form must hold afterwards.
//
// What it compares at the read-back (the read-back is a re-read of the created product's publish form, not of a list):
//   - the form must NAME the created product: `data.context.product_id` or the form's own product_id node, as the ANSWER carries it. An answer that names none, or another
//     product, does not confirm anything: the target is ACCEPTED_UNVERIFIED (the context that was asked for is never evidence). Naming through the answer's context ALONE is weak
//     (the platform may echo the context it was asked for): the run says so and the verdict then stands on the values that were compared;
//   - every value the operator set (a path into the form) must read back equal;
//   - the category (goods_category.category_leaf_id): a category source must come back in the requested category; a copy must come back in the copied product's own category
//     when the copy form carries one (when it does not, the category is NOT compared and the run says so);
//   - every other node the request sent must read back UNCHANGED (kind and digest, never values): a node that moved makes the target CHANGED_WITH_SIDE_EFFECT. The nodes the
//     form's own action rules can change because of what was set, and the product_id node (it is filled by the create), are expected to move and are only reported.
// VERIFIED_SUCCESS means all of that held: the platform acknowledged the create with a product id, and a re-read of a form that names that product showed the values, the
// category and the unset nodes as sent. It does NOT say the draft was published or the product passed review: the mode's own state (审核 / 售卖) is not read, and no list
// read-back exists yet (the product-status reader only lists products under stock management).
//
// The way back. A create cannot be undone by writing the other way: `restorable: false` (the run's restore stays empty, said in a note). What can be done to a product this
// command created, by other commands: a DRAFT can be deleted (the page's `deleteDraft` / `batchDeleteDraft`: `fxg product-draft-delete`, create-draft-delete.mjs; the draft
// is gone and this is not undoable). A product created with --mode publish goes to the platform's REVIEW (check_status 2). While it is in review `fxg product-publish-cancel`
// (the fx-shelf command: the platform's `cancelPublish`, 撤销审核 / 终止发布) withdraws the submission — it acts on a product whose goods-list row shows the new version in review
// (draft_status 2) and whether a FIRST submission reads that way is not known; `fxg product-offline` / `product-delete` / `product-purge` take only products that read on-sale
// (status 0 with check_status 3) or off the shelf, and product-draft-delete is for drafts. So a first real run should be --mode draft.
//
// What is not covered (every item is also a warning in a run that meets it):
//   - the page's ACTION engine: the platform's js_handler / js_condition / refetch actions run when a field changes or the form loads; the ones that
//     depend on a field you set, and the ones that run on load, are listed but NOT run — so a field the page would have computed or a form the page
//     would have re-fetched after your change is not (an evidence request is open for capturing a real edit sequence);
//   - the page's pre-submit steps: generating the detail decoration (formatPrettifyForProduct), saving a size chart, normalising the height-weight chart;
//   - uploading images or video IN THIS COMMAND: values that name files (pic, long_pic, …) are taken as they are — reuse the ones a copy carries, give the URLs
//     `fxg product-image-upload` returned for local files (the page's own picture upload, POST /product/img/batchupload: a separate write command of this loop, create-image-upload.mjs,
//     which needs the shared change SC-1 for the file body), or read another product's with `fxg product-schema --product-id <id> --node pic`; a video is not driven;
//   - the page's anti-simulated-click check (publishClickStat, 50445.5912e03a.js raw offset 9821, made only when the platform's config enables it:
//     the store starts with `publishClickRiskCheckConfig={enable:!1,…}`, raw offset 21407, and its source is in a chunk that is not in the store);
//   - the verification code some answers ask for (code 400012 with data.need_verify and data.verify_uuid: the page opens a captcha and sends the SAME
//     request again with verify_uuid): src/risk.mjs treats that answer as a wall — the run stops (exit 76), nothing is re-sent, the operator does it in the page.
//
// `--with-request-extra` adds the page's request_extra field. It is OFF by default (the sibling write commands do not imitate the page's client-side tokens either; the
// decision whether this tool should compute it at all is open, handoff D-1): whether the platform requires it is not known, and its answer says. See create-signature.mjs
// for what that value is and why it lives in its own file.
//
// A form that already carries a product id is not created: the page picks its endpoint by the form's product_id node (50445 raw offsets 27675 / 28614: a value there means
// editWithSchema), so such a form is a blocker here, never sent to the create endpoint.
//
// Targets: exactly one product per run (one request, one answer). A second product is a second run.

import { usageError } from '../../errors.mjs';
import { readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import {
    APPID_TYPE_READING, BUTTON_MAPPING_INFERENCE, CHECK_STATUS, CREATE_PATH, FORM_TIMEOUT_MS, QUERY_DEFAULTS, bodyOutline, createBody, createRequest, createdProductId, exactBody, initialValues, namedProduct, newPublishId,
    parseSchema, productContext, readShopId, sameValue, schemaRequest, shortValue, valueKind, watchReadBack,
} from './create-schema.mjs';
import { MAX_SETS, MODES, agreementOption, assertNoOverlap, checkId, parseSetFlag, readCreateSpec, singleOption } from './create-spec.mjs';
import { prepareSubmission, valueAt } from './create-submission.mjs';
import { contextFor, modelFor } from './product-create-schema.mjs';

export const MAX_TARGETS = 1;
const PLAN_KEY = 'new-product';
const CREATED = 'created';
const NOT_CONFIRMED = '(the re-read does not confirm it is this product\'s form)';

// The options that take ONE value are lists for the parser (a repeated one would otherwise silently keep only the last: a mode or a source nobody chose); `singleOption` refuses a repeat.
export const options = {
    'copy-id': { type: 'list' }, 'category-id': { type: 'list' }, mode: { type: 'list' }, agreement: { type: 'list' }, spec: { type: 'list' }, set: { type: 'list' }, 'with-request-extra': { type: 'boolean' },
    ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg product-create — create a product: a copy of one, or a new one in a category, as a draft or published (WRITE: a preview unless --execute)

  --copy-id <id>       create it as a copy of that product (the page's 复制商品): the platform fills the form from it
  --category-id <n>    create it fresh in that LEAF category (see \`fxg categories\`; \`fxg product-schema --category-id <n>\` lists what it needs). The request for the
                       category's form is the category picker's own call for a normal goods type (create-schema.mjs lists what is still a reading) — prefer --copy-id
                       for a first real run, whose form the platform pre-fills
                       exactly one of the two, here or as "source" in the agreement file
  --mode draft|publish draft = the page's saveGoods (check_status 1, 保存草稿); publish = its publishGoods (check_status 2, 发布商品, goes to the platform's review). That these are what
                       the two buttons do is inferred from the function and event names: no capture shows the click. Required: no default.
  --agreement <file>   the written agreement, JSON: { "source": {"copy": "<id>"} | {"category": "<id>"}, "mode": "draft|publish",
                       "set": { "<node or path>": <JSON value>, … }, "note": "…" } (unknown or repeated keys are refused). What to create, in which mode
                       and which values to put in: the values it sets are what the read-back must show. (--spec is the same option under its earlier name.)
  --set <path>=<json>  one value to put into the form, repeatable (a text value needs its quotes: --set 'title="…"'); with the agreement file, both count
                       A path is a node id (\`title\`) or something inside its value (\`sku_detail[0].price\`, \`category_properties.<id>\`).
  --with-request-extra send the page's request_extra field: an integrity value the page's own code computes from the shop id and a salt the platform serves. OFF by
                       default — this tool does not imitate the page's client-side tokens unless asked (the sibling write commands do not either). Whether the platform
                       requires it is not known, and its answer says.
${WRITE_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}                       (a write takes the page transport only: --transport http is a usage error, and DY_TRANSPORT does not apply to writes)
  --out <file>         write the JSON result to a file

What a run does: reads the shop id, asks the platform for the form (POST /product/tproduct/getSchema, the page's own request for a form), puts your values in, checks
the result with the page's own rules (required fields; min, max, precision, max_length, min_length, reg_exp, array_min_length, array_max_length, must_equal … on nodes, on
the children of a map value and on table columns — a rule that needs the platform's expression engine, or that sits on the children of a list value, is listed as not
evaluated, never as passed), and builds the request the page's save / publish button is derived from (POST /product/tproduct/addWithSchema?check_status=<1|2>, JSON;
known differences from the page's own request are listed in the result's create.differences). The EXACT body of that request is in the result's create.requestBody (the shop id,
wherever it stands — in the page's publish id or another text, in a key, or as a number of its own —, the signature and the session values are hidden; nothing else is changed) — the shared \`request\` field carries only an outline of it, because it masks
every run of six or more digits. A number above 2^53 in the served form blocks the create (JSON would send another one).
Without --execute it prints all of that and sends nothing: a preview makes reads only (the shop id, and the form request — this tool creates nothing with it; whether the
platform records a publish session for that request is not known). With --execute it sends the create ONCE (never retried), then reads the new product's form back by the id in
the answer and compares: that the form names the new product, every value you set, the category, and every other node the request sent (a node that moved is
CHANGED_WITH_SIDE_EFFECT). The tool adds no gate: whether to publish is yours.
A blocked create (a node the form does not have, hidden or disabled; a required field left empty; a value that breaks a rule of a node or table cell you changed; a form that
already carries a product id) is never sent, in a preview or a run. A create cannot be undone by this command (restore is empty on purpose): a DRAFT can be deleted
(\`fxg product-draft-delete\`); a product created with --mode publish goes to the platform's review, where \`fxg product-publish-cancel\` (the fx-shelf command, 撤销审核) withdraws
a submission the goods list shows as in review (whether a FIRST submission reads so is not known), and product-offline / product-delete / product-purge take only on-sale or
off-shelf products — so use --mode draft for a first real run. An answer that asks
for a verification code is a wall: exit 76, nothing is re-sent. Only ONE product per run.
Outcomes: VERIFIED_SUCCESS = the platform acknowledged the create with a product id and a re-read of a form that names that product shows your values, the category and the
unset nodes as sent. It does not say the product passed review or went on sale. CHANGED_WITH_SIDE_EFFECT = your values are there but other nodes read differently.
ACCEPTED_UNVERIFIED / OBSERVED_DESIRED_STATE / INDETERMINATE = read the product before acting again (a lost answer leaves no id to read back: look for the product in the
platform before creating it again); FAILED = the platform said no, in its own words. Not covered: the platform's action rules are listed but not run; the page's decoration /
size-chart steps; image upload in this command (a picture is given as the values the form holds — a copy carries them; \`fxg product-image-upload\` uploads local files and returns
the URLs a pic node holds as a list of { url } — \`--set 'pic=[{"url":"<the url>"}]'\`; or read another product's with \`fxg product-schema --product-id <id> --node pic\`); video is not driven.
Availability: registered and previewable; execution path verified offline against a fake platform; the requests are built from the page's code (grade B; the --category-id route
is the picker's call with the readings create-schema.mjs lists) and have not been seen on the wire; real execution is not authorized and this command has never run against the platform.
Not verified: every request and answer on the wire; whether the platform accepts the request without, or with, request_extra.
`;

/** Every usage error of a run is raised here, before the transport exists: what to create, in which mode, which values. */
export function readRequest(opts) {
    const { file: specFile, flag: specFlag } = agreementOption(opts);
    const spec = specFile !== undefined ? readCreateSpec(specFile, { flag: specFlag }) : { source: null, mode: null, sets: [], note: null };
    const flags = [['copy', 'copy-id'], ['category', 'category-id']].map(([kind, name]) => [kind, name, singleOption(opts[name], name)]).filter(([, , value]) => value !== undefined);
    if (flags.length > 1) throw usageError('give --copy-id or --category-id, not both');
    let source = spec.source;
    if (flags.length === 1) {
        if (source !== null) throw usageError(`the source is given twice (--${flags[0][1]} and "source" in the agreement file)`);
        source = { kind: flags[0][0], id: checkId(flags[0][2], `--${flags[0][1]}`) };
    }
    if (source === null) throw usageError('give what to create: --copy-id <product id> or --category-id <leaf category id> (or a "source" in the agreement file)');
    const flagMode = singleOption(opts.mode, 'mode');
    if (flagMode !== undefined && spec.mode !== null) throw usageError('the mode is given twice (--mode and "mode" in the agreement file)');
    const mode = flagMode ?? spec.mode;
    if (mode === null || mode === undefined) throw usageError('give --mode draft or --mode publish (or "mode" in the agreement file): there is no default');
    if (!Object.hasOwn(MODES, mode)) throw usageError(`--mode must be "draft" or "publish" (got "${String(mode).slice(0, 30)}")`);
    const sets = [...spec.sets, ...(opts.set ?? []).map((text) => parseSetFlag(text, '--set'))];
    if (sets.length > MAX_SETS) throw usageError(`${sets.length} values to set; at most ${MAX_SETS}`);
    assertNoOverlap(sets);
    return { source, mode, sets, note: spec.note, withRequestExtra: opts['with-request-extra'] === true };
}

/** Everything a run works out from the form and the request before anything is sent: pure. */
export function buildCreate({ schema, req, shopId }) {
    const prepared = prepareSubmission({ schema, req, shopId, expectMoves: ['product_id'] });
    const checkStatus = CHECK_STATUS[req.mode];
    const { signature, values } = prepared;
    const blockers = [...prepared.blockers];
    // The page picks the endpoint by this node's value (`t ? editWithSchema : addWithSchema`), so a form that has one is a form the page would EDIT.
    if (values.get('product_id')) {
        blockers.push('the form served for this source already carries a product id (node "product_id"): the page sends such a form to editWithSchema, i.e. it would EDIT that product, not create one; this command creates, so nothing is sent');
    }
    const body = req.withRequestExtra === true && signature === null
        ? null
        : createBody({ schema, values, checkStatus, requestExtra: signature === null ? undefined : signature.extra, model: prepared.model });
    return { ...prepared, blockers, checkStatus, body };
}

/**
 * The category the created product should be in. A category source: the requested one, always (a form that does not show its category cannot confirm it, and then the target is not
 * called verified). A copy: the copied product's own, when its form carries one; null when it does not (the category is then not compared, and the run says so).
 */
function expectedCategory(schema, values, req) {
    if (req.source.kind === 'category') return String(req.source.id);
    const node = values.get('goods_category');
    const own = node !== null && typeof node === 'object' && !Array.isArray(node) ? node.category_leaf_id : undefined;
    if (schema.nodes.get('goods_category') === undefined || own === undefined || own === null) return null;
    return String(own);
}

/**
 * The answer of addWithSchema as the base attributes it: one target, acknowledged when `data.product_id` names a product — a NEW one. A copy whose answer names the product it was
 * copied FROM has no new product to show: the platform may have changed the source in place, or echoed the id it was asked to copy, and nothing here can tell which. That id is an
 * anomaly (the target is INDETERMINATE), never `created.id` (the way back — `fxg product-draft-delete` — is aimed at the created id, and must never be aimed at the source), and it is not
 * read back (a read of the source that shows the requested values would read as the success it is not).
 */
function makeParse(created, source) {
    return function parseCreateAnswer(data, { expectedIds, contract }) {
        const anomalies = [];
        let id = null;
        try {
            id = createdProductId(data);
        } catch (err) {
            anomalies.push(String(err.message).replace(/^\[[A-Z_]+\] /, ''));
        }
        if (id === null && anomalies.length === 0) anomalies.push('the platform answered success but named no product (data.product_id is missing or 0)');
        if (id !== null && source.kind === 'copy' && id === source.id) {
            created.answeredSource = id;
            anomalies.push(`the platform answered with the id of the product that was copied (${id}), not a new one: it may have changed that product in place or echoed the id it was asked to copy; nothing shows that a new product exists`);
            id = null;
        }
        created.id = id;
        return {
            reportedErrorCount: null, attributedFailures: 0, unattributedFailureCount: 0, unattributedMessages: [], notices: [], hasExplicitFailure: false,
            hasUnattributedError: false, failuresById: new Map(), acknowledgedIds: id === null ? new Set() : new Set(expectedIds.map(String)), listPresent: false,
            listEnumerates: false, contract, expectedIds: expectedIds.map(String), missingIds: [], extraIds: [], duplicateIds: [], anomalies, trustworthy: anomalies.length === 0,
        };
    };
}

const WAY_BACK = 'A create cannot be undone by this command. A DRAFT can be deleted with `fxg product-draft-delete` (the platform\'s deleteDraft / batchDeleteDraft: the draft is gone, '
    + 'not undoable). A product created with --mode publish goes to the platform\'s REVIEW (check_status 2): while it is in review `fxg product-publish-cancel` (the fx-shelf command, the '
    + 'platform\'s cancelPublish = 撤销审核 / 终止发布) withdraws the submission — it acts on a product whose goods-list row shows the new version in review (draft_status 2), and whether a '
    + 'FIRST submission reads that way is not known. `fxg product-offline`, `fxg product-delete` and `fxg product-purge` take only products that read on-sale (status 0, check_status 3) '
    + 'or off the shelf, and product-draft-delete is for drafts. Use --mode draft for a first real run.';

/**
 * The page's own names for a product's `check_status` (main.72e835e5.js raw offset 156628: `e[e["未提交"]=1]="未提交", e[e["商品审核中"]=2]="商品审核中", e[e["审核通过"]=3]=…`). Only these six are
 * named here: the captured stock rows read another number (7) that this file has no evidence to name.
 */
export const CHECK_STATUS_NAMES = Object.freeze({ 1: '未提交', 2: '商品审核中', 3: '审核通过', 4: '商品审核驳回', 5: '封禁', 6: '商品解封' });

/**
 * What to do after a submit to see what the platform made of it. This run reads no state after the create (the form read-back is what it verifies): `fxg product-status` is the
 * registered read that shows a product's `status` / `check_status` (the 库存管理 list, with its own shelf label), and the names of the numbers are the page's. Nothing here says what the
 * platform DOES with a submit — that has not been seen.
 */
export function afterSubmitHint(mode, productId, answeredSource = null) {
    let read = `fxg product-status --product-id ${productId}`;
    if (productId === null) {
        read = answeredSource === null
            ? 'no product id came back, so there is nothing to read: look for the product in the platform before creating it again'
            : `the answer named the product that was copied (${answeredSource}), not a new one, so there is no new product id to read: read that product with \`fxg product-schema --product-id ${answeredSource}\` to see whether the platform changed it, and look in the platform for a new product before creating again`;
    }
    return {
        read,
        checkStatusNames: CHECK_STATUS_NAMES,
        note: `--mode ${mode} ${mode === 'publish' ? 'is the page\'s 发布商品 (a submission for review; check_status 2 is 商品审核中 in the page\'s enum)' : 'is the page\'s 保存草稿 (a draft, not a submission)'}; `
            + 'what the platform does with it after the submit has not been seen on the wire, and this tool neither reads the review state nor waits for it. The stock list may not hold a draft at all: '
            + '`found: false` there means "this list does not hold it", not "it was not created".',
    };
}

const CATEGORY_ROUTE = 'grade B, with readings — the request is the category picker\'s own call for a NORMAL goods type (38941.e24786c5.js raw offset 21694): context { feature: { session_publish_id, '
    + 'image_smart_publish_info: "[]" }, category_id, operation_type: "select_normal,normal", ability: [] } and the first-fetch model { pic: { value: [] }, title: { value: "" }, goods_category_appeal: '
    + '{ value: false } }. Still readings, not copies: the picture entry of the model (an empty list, or no value key at all), context keys the page takes from its URL (btm_* …), an auction-type '
    + 'shop\'s goods type, and the picker\'s extra prefetch request. Nothing of it has been seen on the wire; a copy (--copy-id) is the better source for a first real run.';

/** The differences between the request built here and the page's own, for the result (create-schema.mjs holds the account). */
const DIFFERENCES = [
    'the page\'s pre-submit steps are not run (decoration generation, size-chart template, height-weight chart)',
    'the page\'s request class adds __token / _lid to the query and the body and X-TT-From-* headers; this request has none of them (the transport adds the page SDK\'s signature and the anti-forgery header)',
    'the page\'s action engine is not run: what the platform\'s action rules would have computed after a change is not computed',
    'the page also spreads publishStore.getExtraParams() (the form provider\'s publishExtraParams prop, set by a page container whose chunk is not in the local store) into the body; this body has none',
    'key order of the body and the context is this tool\'s reading of the page\'s code',
    APPID_TYPE_READING,
];

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const req = readRequest(opts); // every usage error is raised here, before the transport exists
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const shopId = await readShopId(t, site);
        const publishId = newPublishId(shopId, (ctx.now ?? Date.now)());
        const context = contextFor(req.source, publishId);
        const what = `商品发布表单 (${req.source.kind} ${req.source.id})`;
        const schema = parseSchema(await readJson(t, site, schemaRequest(site, context, modelFor(req.source)), { what, timeoutMs: FORM_TIMEOUT_MS }), what, { requested: context });
        const built = buildCreate({ schema, req, shopId });
        const created = { id: null, answeredSource: null };
        const readBack = { confirmed: null, named: null, reason: null, weak: null };

        const category = expectedCategory(schema, built.values, req);
        const expectations = [
            ...req.sets.map((s) => ({
                field: s.path, desired: shortValue(s.value),
                matches: (row) => sameValue(valueAt(row.values, s.segments), s.value),
                observed: (row) => shortValue(valueAt(row.values, s.segments)),
            })),
            ...(category === null ? [] : [{
                field: 'goods_category.category_leaf_id', desired: category,
                matches: (row) => String(valueAt(row.values, ['goods_category', 'category_leaf_id'])) === category,
                observed: (row) => shortValue(valueAt(row.values, ['goods_category', 'category_leaf_id'])),
            }]),
        ];
        const warnings = [...built.warnings];
        if (category === null) warnings.push('the category was NOT compared: the copy form carries no goods_category.category_leaf_id, so there is nothing to say the created product should be in');
        if (req.source.kind === 'category') warnings.push(`--category-id: ${CATEGORY_ROUTE}`);

        const sent = built.body === null ? 0 : Object.keys(built.body.schema.model).length;
        const summary = `${req.mode === 'draft' ? 'save a draft of' : 'publish'} a new product ${req.source.kind === 'copy' ? 'copied from a product' : 'in a category'}: the form has ${schema.order.length} nodes (${sent} sent), ${built.changed.length} set by you`;
        const plan = {
            id: PLAN_KEY, current: '(no product yet)', desired: CREATED,
            blocked: built.blockers,
            previewDetail: built.blockers.length > 0 ? `blocked (${built.blockers.slice(0, 5).join('; ')}${built.blockers.length > 5 ? `; … ${built.blockers.length - 5} more` : ''}); nothing would be sent for it` : summary,
            alsoRequested: expectations,
            watched: built.watch.watched,
        };

        for (const line of warnings.slice(0, 10)) ctx.note?.(`warning: ${line}`);
        if (warnings.length > 10) ctx.note?.(`warning: … ${warnings.length - 10} more in the result (create.warnings)`);

        const run = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'new_product', endpointName: CREATE_PATH, attempts: () => writeAttempts(t), maxTargets: MAX_TARGETS, restorable: false,
            parse: makeParse(created, req.source),
            watchFields: built.watch.watchFields, expectFields: built.watch.expectFields,
            readValue: (row) => (row === null ? null : (row.confirmed ? CREATED : NOT_CONFIRMED)),
            // the shared `request` field masks every run of six or more digits, so it carries an outline; the exact body is `create.requestBody`
            describeRequest: () => ({
                method: 'POST', path: CREATE_PATH, query: { check_status: String(built.checkStatus), ...QUERY_DEFAULTS }, body: bodyOutline(built.body, 'create.requestBody'),
            }),
            send: () => sendWrite(t, site, createRequest(site, { checkStatus: built.checkStatus, body: built.body }), { timeoutMs: FORM_TIMEOUT_MS }),
            verify: async () => {
                if (created.id === null) return new Map();
                const readContext = productContext(created.id, publishId);
                const back = `商品 ${created.id} 的发布表单`;
                const stored = parseSchema(await readJson(t, site, schemaRequest(site, readContext), { what: back, timeoutMs: FORM_TIMEOUT_MS }), back, { requested: readContext });
                // whose form this is comes from the ANSWER alone: what was asked for is not evidence
                const named = namedProduct(stored);
                const confirmed = named.conflict === null && named.id === created.id;
                Object.assign(readBack, {
                    confirmed, named: named.by,
                    reason: confirmed ? null : (named.conflict ?? (named.id !== null ? 'the re-read form names another product' : `the re-read form names no product${named.unreadable ? ` (${named.unreadable})` : ''}`)),
                    weak: confirmed && named.by === 'context',
                });
                if (readBack.weak) {
                    ctx.note?.('note: the re-read form names the created product only through the answer\'s own context (the form\'s product_id node did not): the platform may simply echo the context it was asked for, '
                        + 'so that naming is weak evidence of whose form it is; the values that were compared are what carries the verdict');
                }
                const storedValues = initialValues(stored);
                return new Map([[PLAN_KEY, {
                    productId: created.id, confirmed, values: storedValues,
                    ...watchReadBack(stored, storedValues, req.sets, [...built.watch.watchFields, ...built.watch.expectFields]),
                }]]);
            },
        });
        return finishWrite({
            site, command: 'product-create', execute: opts.execute, run, ctx,
            extra: {
                create: {
                    source: req.source, mode: req.mode, checkStatus: built.checkStatus, note: req.note,
                    form: { nodes: schema.order.length, sent, checkedRules: built.checked, pageTypesChecked: built.typesChecked, droppedMembers: built.dropped },
                    set: req.sets.map((s) => ({ path: s.path, value: s.value, valueKind: valueKind(s.value) })),
                    blockers: built.blockers, warnings, notEvaluated: built.skipped.slice(0, 100),
                    signature: built.signature === null ? null : { key: built.signature.key, rounds: built.signature.rounds, degraded: built.signature.degraded },
                    withRequestExtra: req.withRequestExtra,
                    compared: {
                        setValues: req.sets.length, category: category === null ? null : category,
                        categoryCompared: category !== null,
                        unsetNodesWatched: built.watch.watchFields.length, expectedToMove: built.watch.expectFields.map((f) => f.slice('node:'.length)),
                    },
                    readBack,
                    // EXACTLY what is (a run) or would be (a preview) sent, except the signature, the session values and the shop id (see exactBody); null when nothing can be built
                    requestBody: built.body === null ? null : exactBody(built.body, { shopId }),
                    categoryRoute: req.source.kind === 'category' ? CATEGORY_ROUTE : null,
                    differences: DIFFERENCES,
                    wayBack: WAY_BACK,
                    afterSubmit: afterSubmitHint(req.mode, created.id, created.answeredSource),
                    created: created.id === null ? null : { productId: created.id },
                },
                gradeB: `${req.source.kind === 'category'
                    ? 'the requests are derived from the page\'s own code (the category route is the category picker\'s call for a normal goods type, with readings: see create.categoryRoute); none has been compared with one captured on the wire'
                    : 'the requests are derived from the page\'s own code; none has been compared with one captured on the wire'}; ${BUTTON_MAPPING_INFERENCE}`,
            },
        });
    } finally {
        t.close();
    }
}
