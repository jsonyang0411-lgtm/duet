// `fxg product-publish-cancel` — 撤销审核 / 终止发布: withdraw the new version a product has submitted for review, the 商品管理 page's 「撤销审核」 button in the row's 「新版本状态」
// popover (its confirm is titled 「终止发布」). MODULE-MAP FX-03. WRITE: a preview unless --execute. NOT a delete, NOT an off-shelf: nothing is removed and the product's shelf state is not
// touched — the submission is withdrawn.
//
// AVAILABILITY (2026-09-30): (1) registered-ready and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in shapes the page's
// code (and the captured goods list) shows; (3) real execution: not authorized; (4) never executed on the platform, never read back there. Every request of it is grade B and none has been seen on
// the wire: the target read (the goods list's 全部 tab with the product_id filter) is unseen too (evidence request E-11).
//
// EVIDENCE GRADE B. Read in the local script store (ffa-goods, 2026-09-30; raw character offsets; the shared mechanics and the citations of the request family are in product-shelf-common.mjs):
//   - the wrapper (async/50815.64301eb7.js, module 86466, the function before `deleteDraft`, @5167): `w=function(t){var r=t.product_id,n=t.publish_id;return(0,i.bE)("/product/tproduct/cancelPublish",
//     {product_id:r,publish_id:n},{dataType:"formData"})}` — POST, `dataType:"formData"`, body { product_id, publish_id }: ONE product per request, no channel type, no operation id.
//   - the button (async/57160.2659a929.js, module 17725, exported `I`, @2160; the gate `if(2===n){if(x||!(void 0===j||j))…}` @3040, the call at @3756): shown when the new version's `draft_status` is 2, the shop is not a main shop (`isMainShop`) and
//     `canRevoke` is not false, under the text 「新版本审核中，商品不支持编辑。若需要修改信息可撤销审核。」; its confirm: title 「终止发布」, content 「您确定需要终止发布草稿么？终止发布后，商品提审信息将撤回，商品支持编辑操作。」;
//     on OK `(0,u.Ax)({product_id:v,publish_id:String(h)}).then(function(){…success("终止发布成功"),m.current()}).catch(function(e){…error(e.msg||"终止发布失败")})` — the page reads no data from the
//     answer: a business code 0 is 「终止发布成功」 and anything else the platform's own `msg`.
//   - where the values come from (async/11252.11779e39.js, the component that draws the popover, @10201): `goodsInfo` is the goods-list ROW and the props are `draft_status: m, publish_id: x, product_id: y` (@10392)
//     (@10844: `publish_id:x`). The row's `publish_id` is a JSON number, which the page turns into text with `String(h)`; the captured rows also carry `publish_id_str`, the same id as exact text. This
//     command sends publish_id_str (the same digits, and exact where a number above 2^53 would already have been rounded by JSON.parse — a case NO captured row shows: the 18 rows carry 16-digit
//     numbers that are exact, so the unsafe branch is reasoning about the page's code, not something seen on real data).
//   - the state names: the page's own enum for the audit state of the new version (async/420.692e619a.js module 30392, export `Xy` @2542, next to the status and check_status enums) is 0 初始化, 1 草稿待提交,
//     2 草稿审核中, 3 草稿审核通过, 4 草稿审核驳回; the list's 「草稿审核」 filter (async/18349.06b84c8f.js @12434) labels the same numbers 1 待提交, 2 待审核, 3 审核通过, 4 审核不通过 (and 0 全部, the filter's "no
//     filter"); the popover says 「新版本审核中」 for 2; the page's own helper calls a row auditing when check_status or draft_status is 2 (async/3243.8c263fc1.js @10298); the 18 captured rows read
//     draft_status 3. (The 商品审核中 / 审核通过 names of main.72e835e5.js module 45036 are the CHECK_STATUS enum, not this one. The button's own gate is the number 2, not a name.)
// Request: POST /product/tproduct/cancelPublish?appid=1&_bid=ffa_goods, form body   product_id=<id>&publish_id=<publish_id_str>&appid=1&_bid=ffa_goods.
// What the page's own request has and this one has not: PAGE_ONLY_PARTS (product-shelf-common.mjs) — __token / _lid and the four X-TT-From-* headers; whether a write needs them is not known.
//
// State and read-back. Before and after, the product's row on the goods list's 全部 tab (product-shelf-list.mjs): "in-review" = its draft_status is 2, "not-in-review" = any other number. Only
// "in-review" is written; a product that does not read it is NO_CHANGE_NEEDED (there is no submission to withdraw), one the list does not hold is never sent, and one whose row records no
// submission (a publish_id_str that is not a positive whole number) is blocked. VERIFIED_SUCCESS needs the platform's acknowledgement AND a row that no longer reads draft_status 2. What
// draft_status a withdrawn version reads is NOT known (the page's words: the submission is withdrawn and the product can be edited again), so any number but 2 counts, and the result names none.
// A review that finishes by itself between the read and the read-back (draft_status 3 or 4) reads as "not in review" too: only the platform's acknowledgement ties the state to this request.
// A product that was never on sale may leave the goods list altogether when its first submission is withdrawn (it becomes a draft): the read-back then finds nothing and the target stays
// ACCEPTED_UNVERIFIED — never a success.
//
// Answer. The page reads nothing from it (see above), so nothing is known: an answer that is not a per-product list is not an anomaly and the read-back decides; a list that is there must be the
// per-product { product_id, code, msg } shape every batch call of this family answers with, and a target it names as failed is FAILED with its words.
//
// The way back. NONE by this tool (restorable: false): a withdrawn submission is submitted again by publishing the product from the page. MAX 1: the page's button acts on one product's submission,
// and the request names one product and one publish id — a run takes one target.
//
// Not verified: the request on the wire, the answer's shape, the goods list's 全部 tab and its product_id filter (E-11), what draft_status a withdrawn version reads, that a product whose
// new version is in review is listed under that tab, that the list read-back sees the change at once, what a main shop (the page hides the button for it) or `canRevoke: false` (a list-level
// setting) means for the request.

import {
    GOODS_COMMON, NOT_SENT_HELP, PAGE_ONLY_PARTS, SHELF_OPTIONS, goodsFormRequest, nameOrNull, parseBatchProductAnswer, runShelfCommand, shelfHelpTail,
} from './product-shelf-common.mjs';
import { DRAFT_IN_REVIEW, DRAFT_STATUS_NAMES, publishIdOf, readGoodsRow } from './product-shelf-list.mjs';

export const IN_REVIEW = 'in-review';
export const NOT_IN_REVIEW = 'not-in-review';
const PATH = '/product/tproduct/cancelPublish';

export const options = { ...SHELF_OPTIONS };

export const help = `dy fxg product-publish-cancel — withdraw the new version a product has submitted for review, 撤销审核 / 终止发布 (WRITE: a preview unless --execute)

  --product-id <id>    the product (digits): ONE product per run (the page's 「撤销审核」 acts on one product's submission)
  --from in-review     (optional) the approved CURRENT state: a product that no longer reads in-review is not written (STATE_CONFLICT)
${shelfHelpTail('For this command "to" is "not-in-review" and "from" is empty or "in-review"; an agreement lists one target.')}
Platform function: 商品管理 › the row's 新版本状态 › 撤销审核 (the page's confirm is titled 终止发布: 「您确定需要终止发布草稿么？终止发布后，商品提审信息将撤回，商品支持编辑操作。」),
POST /product/tproduct/cancelPublish with the page's own form body (product_id and publish_id), sent ONCE and never retried. It withdraws the submission of the product's new version: it is
not a delete and not an off-shelf, and nothing is removed by this tool. The product is read first from the 商品管理 list (tab 全部, the page's product search): in-review = the new version's
draft_status is 2 (草稿审核中 in the page's own enum, 待审核 in the list's 草稿审核 filter, 「新版本审核中」 in the page's popover — the state the page shows the button for); any other state is NO_CHANGE_NEEDED (nothing to withdraw); a product the list does not hold, or whose row records no
submission (publish_id_str), is never sent. The platform's own refusals (the page hides the button for a main shop) come back as its own words. Read back afterwards from the same row:
VERIFIED_SUCCESS only when the platform acknowledged it AND the row no longer reads draft_status 2 (what number a withdrawn version reads is not known, so none is claimed; a review that finished by
itself in between reads the same way, and only the acknowledgement ties the state to this request); a product that was never on sale may leave the list altogether and then stays ACCEPTED_UNVERIFIED.
NOT restorable by this tool: the run's restore stays empty on purpose; a withdrawn submission is submitted again by publishing the product from the page. The request shown in the result is the one that is
sent, the exact publish_id of the submission included (it is the product's own submission id; \`submissions\` names it too). The page reads nothing from the answer,
so an answer that is not a per-product list is not an error and the read-back decides. The page transport is the way this write was designed for (the page adds its signature and anti-forgery
header); over HTTP it is unverified, so --transport http is refused. Outcomes: ACCEPTED_UNVERIFIED / OBSERVED_DESIRED_STATE / INDETERMINATE mean read the product before acting; FAILED = the
platform said no (its own words are kept); STATE_CONFLICT = the approved state no longer holds.
${NOT_SENT_HELP}Availability: registered and previewable; execution path verified offline against a fake platform; the request and the goods-list read are built from the page's code (grade B) and have
not been seen on the wire; not executed on the platform.
`;

/** The fields of the cancel request: the page's `{ product_id, publish_id }` and the common data its request class adds (the preview shows this, the send encodes it). */
export const cancelFields = (productId, publishId) => ({ product_id: productId, publish_id: publishId, ...GOODS_COMMON });

/** The request a run sends for this product and submission. */
export const cancelRequest = (site, productId, publishId) => goodsFormRequest(site, PATH, cancelFields(productId, publishId));

/** The state text of a goods-list row for the cancel: "in-review" for the new-version state the page's button belongs to (draft_status 2), else "not-in-review". */
export const reviewText = (row) => (row.draft_status === DRAFT_IN_REVIEW ? IN_REVIEW : NOT_IN_REVIEW);

/** The plan of the run: what to read, what it means, what to send, how to read it back. */
export const SPEC = Object.freeze({
    command: 'product-publish-cancel',
    path: PATH,
    idKind: 'product_id',
    to: NOT_IN_REVIEW,
    toMeaning: 'this command only withdraws a submission that is in review',
    fromChoices: [IN_REVIEW],
    operationPrefix: null,
    maxTargets: 1,
    restorable: false,
    parse: (data, ctx) => parseBatchProductAnswer(data, ctx, { listOptional: true }),
    fields(ids, _operationId, accepted) {
        const [only, ...more] = accepted;
        if (only === undefined || more.length > 0 || typeof only.data?.publishId !== 'string') throw new Error('the cancel request names one product and its publish id; this run has no such single target');
        return cancelFields(only.id, only.data.publishId);
    },
    async read(t, site, id) {
        const row = await readGoodsRow(t, site, id);
        if (row === null) return { absent: true, detail: 'the goods list (tab 全部) holds no such product; nothing is sent for it' };
        const data = { draftStatus: row.draft_status, publishId: publishIdOf(row) };
        if (row.draft_status !== DRAFT_IN_REVIEW) return { current: NOT_IN_REVIEW, noChange: true, data };
        if (data.publishId === null) {
            return { current: IN_REVIEW, data, blocked: `the row reads in review (draft_status 2) but records no submission to withdraw (publish_id_str is ${JSON.stringify(row.publish_id_str).slice(0, 40)}, not a positive whole number)` };
        }
        return { current: IN_REVIEW, data };
    },
    async readBack(t, site, id) {
        const row = await readGoodsRow(t, site, id);
        return row === null ? null : reviewText(row);
    },
    resultExtra: ({ targets, reads }) => ({
        submissions: targets.flatMap((target, i) => (reads[i].data === undefined ? [] : [{
            productId: target.id, draftStatus: reads[i].data.draftStatus, draftStatusName: nameOrNull(DRAFT_STATUS_NAMES, reads[i].data.draftStatus), publishId: reads[i].data.publishId,
        }])),
    }),
    noteSuffix: 'This withdraws the submission of the product\'s new version (终止发布); it deletes nothing and does not take the product off the shelf. This tool cannot put a withdrawn submission back: it is submitted again by publishing the product from the page.',
    extra: {
        platformFunction: '商品管理 › 撤销审核 / 终止发布 (POST /product/tproduct/cancelPublish): withdraws the submission of the product\'s new version',
        evidence: {
            grade: 'B',
            wire: 'neither the request nor the goods list\'s 全部 tab with the product_id filter has been seen on the wire',
            built: 'from the page\'s own front-end code',
            notSent: PAGE_ONLY_PARTS,
            unknown: 'what draft_status a withdrawn version reads; whether the platform refuses the request for a main shop or when canRevoke is false',
        },
        readBackLimit: 'the read-back looks at the product\'s row on the goods list (tab 全部): a row that no longer reads draft_status 2 is the platform\'s state, and what number it reads is not claimed (a review that finished by itself in between reads the same way: only the platform\'s acknowledgement ties the state to this request); a product that left the list (a first submission withdrawn may become a draft) is ACCEPTED_UNVERIFIED, not a success',
        undo: 'not restorable by this tool: a withdrawn submission is submitted again by publishing the product from the page (the page\'s confirm says the submission is withdrawn and the product can be edited again)',
    },
});

/**
 * Put the exact submission id back into the request the result prints. The base masks every run of six or more digits in a printed request unless it is one of the targets' own ids (an account or shop
 * id must never be shown), so the publish id would print as <digits> although the body that is sent carries it, and an approver could not see from the request which submission it withdraws. The id is
 * the product's own submission id, read off the platform's row (publishIdOf: digits only) and shown in `submissions` as it is, so showing it in the request too discloses nothing more. Only for the one
 * product whose row it came from; everything else in the request stays as the base printed it. Returns its argument.
 */
export function showExactPublishId(result) {
    const body = result.request?.body;
    const submissions = result.submissions;
    if (body === undefined || body === null || typeof body !== 'object' || !Array.isArray(submissions) || submissions.length !== 1) return result;
    const [only] = submissions;
    if (typeof only.publishId !== 'string' || publishIdOf({ publish_id_str: only.publishId }) === null) return result;
    if (body.product_id !== only.productId || typeof body.publish_id !== 'string') return result;
    body.publish_id = only.publishId;
    return result;
}

export async function run(opts, ctx) {
    const finished = await runShelfCommand(SPEC, opts, ctx);
    showExactPublishId(finished.result);
    return finished;
}
