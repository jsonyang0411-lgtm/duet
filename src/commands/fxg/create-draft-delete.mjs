// `fxg product-draft-delete` (registration-ready; NOT run against the platform): delete DRAFT products for good — the way back of `fxg product-create --mode
// draft`. MODULE-MAP FX-03 (商品维护: 删除). WRITE: a preview unless --execute. IRREVERSIBLE and it says so: nothing takes a deleted draft back.
//
// NOT the recycle-bin delete (`fxg product-delete`: batchDelete, for products that were on the shelf; the recycle bin keeps them and `fxg product-recover` takes
// them out) and NOT the purge (`fxg product-purge`: completeDelete, from the recycle bin). NOT an off-shelf (`fxg product-offline`). This is the platform's own,
// separate function for drafts (草稿): `deleteDraft` / `batchDeleteDraft`.
//
// AVAILABILITY (2026-09-29): (1) registered-ready and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers
// only in shapes the page's code shows; (3) real execution: not authorized; (4) never executed on the platform, never read back there.
//
// EVIDENCE GRADE B for the request; the read-back is B too. What the page's code shows (ffa-goods, 2026-09-29; raw character offsets):
//   - the wrappers (async/50815.64301eb7.js): `deleteDraft` at 5374 — `(0,i.bE)("/product/tproduct/deleteDraft",{product_ids:[r]},{dataType:"formData"})` — and
//     `batchDeleteDraft` at 5912 — `(0,i.bE)("/product/tproduct/batchDeleteDraft",{product_ids:r},{dataType:"formData"})`: POST, form body { product_ids }, nothing
//     else from the page. This command uses the batch form for any number of ids (one or more).
//   - WHERE the page calls it (async/82625.e7e86b95.js, function `G`, raw offset about 8131; the batch bar of goods-list-middle-bar.46b6623a.js, raw offset about 109839, offers
//     `批量删除草稿` as `e4.批量删除草稿 || e2.push({ key: "batch_delete_draft", … action: () => (0,e9.KI)(ids, refresh) })`, its config `e4` deciding per tab): a confirm dialog titled
//     「确认删除草稿？」 with the text 「确定删除所选的N个草稿么？草稿删除后将无法恢复。」 (N = how many are selected), then `(0,g.z1)({product_ids:t})` — `z1` is the batchDeleteDraft
//     wrapper (50815 export `z1`) — then, on success, the toast 「删除成功」 and a refresh of the list; on failure the toast shows the error's `msg` (「删除失败」 when it has none).
//     The page reads nothing of the answer beyond that success / failure (the wrapper resolves with the whole body and `data` is not used), so the answer's shape is unknown.
//   - what marks a DRAFT for the page: a row of its product list carries `draft_status`, `publish_status` and `can_delete_draft` (59478.730ec107.js raw offset 8708:
//     `canDeleteDraft: 1 === e.can_delete_draft`). The draft box's list request is in no capture (handoff E4), so this command has NO way to ask the platform whether a product
//     is a draft, and the page's own tab / row gating is not reproduced.
//   - the request class (main.72e835e5.js `post` at 371769, `tg.setCommonData({_bid:"ffa_goods"})` at 149374): `dataType:"formData"` makes the body a STRING built by
//     the page's form encoder (write-common.mjs: `product_ids[]=<id>`); appid and _bid are content and are sent, in the query and in the body; __token / _lid / the
//     signature / the anti-forgery header are the page SDK's.
// Request: POST /product/tproduct/batchDeleteDraft?appid=1&_bid=ffa_goods, form body   product_ids[]=<id>&…&appid=1&_bid=ffa_goods.
//
// Depends on `./write-common.mjs` (the page's form encoder and `formPost`), which belongs to an earlier wave and must be committed first or together with this file.
//
// State and read-back. Before: the product's publish form is read the way the page's edit URL does (`fxg product-schema --product-id`: POST /product/tproduct/getSchema
// with { context: { product_id } }); a product the platform answers 「商品不存在」 for (the exact message the page compares: 50445.5912e03a.js, `isProductMissing`) is
// not found and is never sent. The form of a draft AND of a product that is on sale are both readable, so this read cannot tell them apart — and nothing else in this command
// can (see above): every located target says so in the preview, the platform decides what `deleteDraft` does to a product that is not a draft, and answers in its own words.
// A form whose ANSWER names another product than the one asked for stops the run (SCHEMA_MISMATCH); one that names none is read as "the platform answered for it" and the
// preview says the form did not name it. After: the same read — the form is gone (商品不存在) = "deleted" and that is ALL it means (a read of one form, not proof the platform
// destroyed everything); the form still readable = the write did not take effect (ACCEPTED_UNVERIFIED). Any other failure of the read is reported as it is and leaves the
// target ACCEPTED_UNVERIFIED — never a success.
//
// Answer. Unknown: the page's code never reads it beyond success / failure. A list of per-product results { product_id, code, msg } (the shape the sibling calls answer with) is
// attributed per product; any other shape is not an anomaly — the read-back decides. Not restorable (restorable: false; restore stays empty on purpose).
// MAX_PRODUCTS is this tool's own ceiling (every target is read before and after), not a platform rule.
//
// Not verified: the request and the answer on the wire; that 商品不存在 is what the platform answers for a deleted draft; what deleteDraft does to a product that is not a
// draft; that the read-back sees the change at once; the HTTP form (refused: a write never goes over HTTP).

import { DyError } from '../../errors.mjs';
import { readJson, schemaMismatch } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, mapLimit, parseIdList } from '../../write-command.mjs';
import { parseWriteResponse, runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { BODY_DEFAULTS, QUERY_DEFAULTS, FORM_TIMEOUT_MS, namedProduct, newPublishId, parseSchema, productContext, schemaRequest } from './create-schema.mjs';
import { singleOption } from './create-spec.mjs';
import { formPost } from './write-common.mjs';

export const MAX_PRODUCTS = 20;
const PATH = '/product/tproduct/batchDeleteDraft';
const READABLE = 'form-readable';
const DELETED = 'deleted';
/** The platform's own words for a product it does not have (the page compares its error message with exactly this). */
const MISSING = / — 商品不存在$/;

/** What every located target says in a preview: the read does not show that the product is a draft. */
const DRAFT_NOT_SHOWN = 'the product\'s publish form is readable, which does not show that it is a draft (the form of a draft and of a live product both read): the platform decides what the delete does to a product that is not one, and a deleted draft cannot be taken back';

// `--product-id` takes ONE value (a comma-separated list of ids): a list for the parser, so that a repeat is refused instead of silently keeping the last.
export const options = { 'product-id': { type: 'list' }, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg product-draft-delete — delete DRAFT products for good, 删除草稿 — CANNOT BE UNDONE (WRITE: a preview unless --execute)

  --product-id <a,b,…> the drafts (digits), at most ${MAX_PRODUCTS}
${WRITE_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function: the platform's own draft delete (deleteDraft / batchDeleteDraft), POST /product/tproduct/batchDeleteDraft with the page's form body
(product_ids[] only), sent ONCE and never retried. The page calls it from the draft box's 「批量删除」 after the confirm 「确定删除所选的N个草稿么？草稿删除后将无法恢复。」 and reads nothing
of the answer beyond success / failure. It is the way back of \`fxg product-create --mode draft\`. It is NOT the recycle-bin delete
(\`fxg product-delete\`), NOT the purge (\`fxg product-purge\`) and NOT an off-shelf (\`fxg product-offline\`). Every product's publish form is read first
(\`fxg product-schema --product-id\`'s read) and again afterwards: a product the platform answers 商品不存在 for is not found and is never sent; after the
write, the form gone (商品不存在) is the only thing that makes a target VERIFIED_SUCCESS, and it means exactly that.
NOT CHECKED: whether a product is a draft. The form of a product that is on sale is readable too, and the list request that would show a product's draft state (the page's
row carries draft_status / can_delete_draft) is in no capture yet, so this cannot tell a draft from a live product: every target says so in the preview, the platform decides
what the request does to one that is not a draft, and answers in its words. Delete only what you know is a draft.
There is NO restore and none is promised: the run's restore stays empty on purpose. Outcomes: ACCEPTED_UNVERIFIED / OBSERVED_DESIRED_STATE /
INDETERMINATE mean read before acting; FAILED = the platform said no (its own words are kept). The page transport is the way this write was designed for;
--transport http is refused (a usage error), and DY_TRANSPORT does not apply to writes.
Availability: registered and previewable; execution path verified offline against a fake platform; the request is built from the page's code (grade B) and has not been seen on
the wire; real execution is not authorized and this command has never run against the platform.
Not verified: the request and the answer on the wire; that 商品不存在 is what a deleted draft answers.
`;

/** The fields the page's request carries for these drafts (the preview shows this, the send encodes it). */
export function draftDeleteFields(productIds) {
    return { product_ids: productIds, ...BODY_DEFAULTS };
}

export function draftDeleteRequest(site, productIds) {
    return formPost({ site, path: PATH, query: QUERY_DEFAULTS, fields: draftDeleteFields(productIds) });
}

/** A platform answer that says the product does not exist: a business refusal whose words end in the platform's own 商品不存在. */
export const isMissingProduct = (err) => err instanceof DyError && err.code === 'PLATFORM_ERROR' && MISSING.test(err.message);

/**
 * One product's publish form through `t`: null when the platform says the product does not exist, else `{ schema, confirmed }` — `confirmed` says whether the ANSWER names that
 * product (data.context.product_id or the form's product_id node; never what was asked for). An answer that names ANOTHER product is SCHEMA_MISMATCH. Anything else is thrown.
 */
export async function readProductForm(t, site, id, publishId) {
    const context = productContext(id, publishId);
    const what = `商品 ${id} 的发布表单`;
    let json;
    try {
        json = await readJson(t, site, schemaRequest(site, context), { what, timeoutMs: FORM_TIMEOUT_MS });
    } catch (err) {
        if (isMissingProduct(err)) return null;
        throw err;
    }
    const schema = parseSchema(json, what, { requested: context });
    const named = namedProduct(schema);
    if (named.conflict !== null) throw schemaMismatch(what, named.conflict);
    if (named.id !== null && named.id !== id) throw schemaMismatch(what, 'the answer names another product than the one asked for');
    return { schema, confirmed: named.id === id };
}

/**
 * The answer as the base attributes it. If `data` is a list it must be the per-product shape { product_id, code, msg } (code 0 = done); a product it names is
 * attributed, a row that is not that shape is an anomaly. Any other shape is NOT an anomaly: nothing in the store says what this answer holds, so the read-back decides.
 */
export function parseDraftDeleteAnswer(_data, { expectedIds, idKind, endpointName, contract, knownNotices, envelope }) {
    const rows = envelope?.data;
    const anomalies = [];
    const list = [];
    const errorDetails = [];
    if (Array.isArray(rows)) {
        rows.forEach((row, i) => {
            if (row === null || typeof row !== 'object' || Array.isArray(row)) {
                anomalies.push(`result row ${i} is not an object`);
            } else if (!Number.isInteger(row.code)) {
                anomalies.push(`result row ${i} has no numeric code`);
            } else if (row.code === 0) {
                list.push({ product_id: row.product_id });
            } else {
                errorDetails.push({ product_id: row.product_id, msg: row.msg });
            }
        });
    }
    const parsed = parseWriteResponse({ list, errorCount: errorDetails.length, errorDetails }, { expectedIds, idKind, endpointName, contract, knownNotices });
    parsed.anomalies.push(...anomalies);
    parsed.trustworthy = parsed.anomalies.length === 0 && !parsed.hasUnattributedError;
    return parsed;
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const ids = parseIdList(singleOption(opts['product-id'], 'product-id', 'several products go in one comma-separated list'), { name: 'product-id', max: MAX_PRODUCTS }); // every usage error is raised here, before the transport exists
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        // The reads need no shop id (the page builds its publish id from the shop id when it knows one and from nothing when it does not).
        const publishId = newPublishId('', (ctx.now ?? Date.now)());
        const forms = await mapLimit(ids, (id) => readProductForm(t, site, id, publishId));
        const plans = ids.map((id, i) => (forms[i] === null
            ? { id, current: '(not found)', desired: DELETED, located: false, previewDetail: 'the platform answers 商品不存在 for this product; nothing is sent for it' }
            : {
                id, current: READABLE, desired: DELETED,
                previewDetail: forms[i].confirmed ? DRAFT_NOT_SHOWN : `${DRAFT_NOT_SHOWN}; the form the platform served does not name this product, so its existence is judged from the answer alone`,
            }));
        const result = await runWritePlan({
            execute: opts.execute, plans, idKind: 'product_id', endpointName: PATH, attempts: () => writeAttempts(t), maxTargets: MAX_PRODUCTS, restorable: false,
            parse: parseDraftDeleteAnswer,
            describeRequest: (accepted) => ({ method: 'POST', path: PATH, query: QUERY_DEFAULTS, body: draftDeleteFields(accepted.map((p) => p.id)) }),
            send: (accepted) => sendWrite(t, site, draftDeleteRequest(site, accepted.map((p) => p.id))),
            verify: async (asked) => new Map(await mapLimit(asked, async (p) => [p.id, (await readProductForm(t, site, p.id, publishId)) === null ? null : READABLE])),
        });
        return finishWrite({
            site, command: 'product-draft-delete', execute: opts.execute, run: result, ctx,
            extra: {
                requestContentType: 'application/x-www-form-urlencoded (the page\'s own form encoding; the preview shows the fields)',
                irreversible: 'a deleted draft cannot be taken back: the run\'s restore is empty on purpose',
                draftCheck: 'none: whether each product is a draft is not established by this command (the form of a draft and of a live product both read; the list request that carries draft_status / can_delete_draft is in no capture)',
                gradeB: 'the request is derived from the page\'s code; it has not been compared with one captured on the wire',
            },
        });
    } finally {
        t.close();
    }
}
