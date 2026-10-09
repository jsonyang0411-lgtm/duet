// `fxg product-offline` — 下架: take products off the shelf, the 商品管理 page's 「下架」 (row) / 「批量下架」 (batch) button. MODULE-MAP FX-03.
// WRITE: a preview unless --execute.
//
// AVAILABILITY (2026-09-29): (1) registered-ready and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in
// shapes the page's code shows; (3) real execution: not authorized; (4) never executed on the platform, never read back there.
//
// EVIDENCE GRADE B. The request is the one the 商品管理 page's own code builds; nothing of it has been captured on the wire. Read in the local script store (ffa-goods,
// 2026-09-29; raw character offsets; the shared mechanics and every citation of the request family are in product-shelf-common.mjs):
//   - the wrapper (async/50815.64301eb7.js @4020 batch, @4201 single):
//       `(0,i.bE)("/product/tproduct/batchOffline",(0,o._)({product_ids:t},r),{dataType:"formData"})`
//     — POST, `dataType:"formData"`, body { product_ids: [ids], ...extra }.
//   - the extra: `Pw(operationId, options)` = `{channel_type:"10", operation_id}` (async/82625.e7e86b95.js, module 58156 @18048); the list's 「批量下架」 button makes the
//     id once per click, `H5("batch_offline")` (goods-list-middle-bar.46b6623a.js @93959), and hands it to the batch hook (82625 `T` @3180 → `(0,g.SD)(ids, r)`). `options` is
//     only set for a shop with channel-product sync (`sync_sub_product`): not sent here, so 渠道品 of the main product are NOT taken off with it. That is the page's OWN confirm dialog: the confirmation (82625 `F`
//     @8784, the branch at @11615) is first offered to a `renderShelveOrOffModal` the list's HOST may supply — `g&&!1!==g({operation:"batchOff",…,onClickOk:function(n){return T(t,i,a,J(n))}})` — and when that
//     returns anything but false it replaces the dialog and the request's extras are `J(n)` of whatever its onClickOk passes (HOST_MODAL_UNKNOWN in product-shelf-common.mjs); no script of the store
//     provides it, so whether the standard list uses one, and what it would add to this request, is NOT known.
//   - the request class (main.72e835e5.js: common data `_bid:"ffa_goods"` @149394, the post helper @149758, `post` @371769): `dataType:"formData"` makes the body a STRING
//     built by the page's form encoder (product-shelf-form.mjs: `product_ids[]=<id>` pairs); appid and _bid are content and are sent, in the query and in the body;
//     `__token` and `_lid` are the request class's own, and so are the four X-TT-From-* headers its interceptor sets (see product-shelf-common.mjs: this tool sends none of them; whether a
//     write needs them is not known), the signature is the SDK's and the anti-forgery header the transport's. The content type is axios's default for a string body: application/x-www-form-urlencoded.
// Request: POST /product/tproduct/batchOffline?appid=1&_bid=ffa_goods, form body
//   product_ids[]=<id>&…&channel_type=10&operation_id=batch_offline_<ms>_<12hex-6hex-12hex>&appid=1&_bid=ffa_goods.
//
// Answer. The page reads `data` as a LIST of per-product results { product_id, code, msg }: code 0 is a success, anything else a failure with msg (82625 `w` @2180). The
// run's `parse` reads the envelope's data and turns the rows into the shape the base attributes from; a product the answer does not mention stays ACCEPTED_UNVERIFIED
// and the read-back decides.
//
// State and read-back. A product's shelf state is what the page's own label says (`fxg product-status`, from the 库存管理 list filtered by product_id_name_list):
// "on-sale" = status 0 and check_status 3 (售卖中), "offline" = status 1 (已下架); every other combination is 未知 to the page and is not written. Only "on-sale" ->
// "offline" is written: an offline product is NO_CHANGE_NEEDED.
//
// The way back. The platform's 「上架」 is `fxg product-online` — a different request, which carries a client-side token this tool does not produce (see that file),
// so whether it is accepted is unverified; and the page says a re-listed product may need a new review (「商品再次上架售卖，需重新提交审核」), except a product that reads
// check_status 7 (可直接上架) after the change. So `restorable: true` only means: the run's `restore` is an agreement for `fxg product-online` (to "on-sale",
// from "offline"); nothing promises that write is accepted or that the product returns to 售卖中. And product-online launches only a product that reads status 1 with check_status 7: what
// check_status the platform leaves after THIS write is NOT known (the 10 captured stock-list rows of offline products all read 7, but none was captured as it was taken off the shelf), so the restore is
// CONDITIONAL — reversible only if the product then reads check_status 7; otherwise product-online blocks it (FAILED, nothing sent, the platform's numbers in the detail). A run that wrote
// says so in its result (`restoreNote`, RESTORE_NOTE), next to `restore` and `undo`.
//
// The page shows extra warnings for hot products (sell_num_30d > 0: 「直播间曝光可能会受影响，且无法获取商品卡免费流量」) and for products in a group-buy (「用户将无法购买」),
// with a running ad plan (「引流计划会下线」) or bound into a combination product (「不可售」). These are UI confirmations the caller owns; the tool adds no gate.
// MAX_PRODUCTS is this tool's own ceiling (every target is read before and after), not a platform rule; no limit for this request was found in the page.
//
// Not verified (needs the operator's change captured): the request on the wire (path, query, form body, content type, encoding), the answer's shape, whether the list's host supplies its own
// confirm dialog (`renderShelveOrOffModal`) that adds fields to the request, that the list read-back sees the change at once, the product_id_name_list filter the reader depends on, what
// check_status an offline leaves, and what `restore` (fxg product-online) does.

import {
    HOST_MODAL_UNKNOWN, MAX_PRODUCTS, NOT_SENT_HELP, OFFLINE, ON_SALE, PAGE_ONLY_PARTS, SHELF_OPTIONS, shelfHelpTail, batchFields, goodsFormRequest, parseBatchProductAnswer, readShelfBack, readShelfRow,
    runShelfCommand, unlabelledBlock,
} from './product-shelf-common.mjs';

export const options = { ...SHELF_OPTIONS };

export const help = `dy fxg product-offline — take products off the shelf, 下架 (WRITE: a preview unless --execute)

  --product-id <a,b,…> the products (digits), at most ${MAX_PRODUCTS}
  --from on-sale       (optional) the approved CURRENT state: a product that no longer reads on-sale is not written (STATE_CONFLICT)
${shelfHelpTail('For this command "to" is "offline" and "from" is empty or "on-sale".')}
Platform function: 商品管理 › 下架 / 批量下架, POST /product/tproduct/batchOffline with the page's own form body (product_ids[], channel_type 10, a fresh operation_id),
sent ONCE and never retried. Not a delete: the product stays in the shop's 已下架 list. The page transport is the way this write was designed for (the page adds its
signature and anti-forgery header); over HTTP it is unverified, so --transport http is refused. Every product is read first (\`fxg product-status\`'s read: on-sale =
status 0 and check_status 3, offline = status 1, the page's own labels) and read back afterwards. A product that is already offline is NO_CHANGE_NEEDED; a product in a
state the page calls 未知, or one the list does not find, is never sent. Channel products (渠道品) of a main product are not touched (the page's optional sync_sub_product is
not sent). Products in a group-buy, with a running ad plan or bound into a combination product are affected as the page's own confirm text says; the tool adds no gate.
Restore: the run's \`restore\` is an agreement for \`fxg product-online\` (to "on-sale", from "offline"); that request carries a client token this tool does not produce, so it may be
refused, it only launches a product that reads check_status 7 (可直接上架) afterwards, and a product that needs review does not go straight back on sale. What check_status an offline leaves is NOT
known: the way back holds only if the product then reads check_status 7, and otherwise product-online blocks the restore (FAILED, nothing sent); a run that wrote says so in \`restoreNote\`. Outcomes: VERIFIED_SUCCESS only when the read-back shows the product offline;
ACCEPTED_UNVERIFIED / OBSERVED_DESIRED_STATE / INDETERMINATE mean read it before acting; FAILED = the platform said no (its own words are kept); STATE_CONFLICT = the
approved state no longer holds.
${NOT_SENT_HELP}Availability: registered and previewable; execution path verified offline against a fake platform; the request is built from the page's code (grade B) and has not been
seen on the wire; not executed on the platform. Not known either: whether the list's host supplies its own confirm dialog (renderShelveOrOffModal) that adds fields to the request (the page's own dialog
adds only sync_sub_product, for a shop with channel-product sync).
`;

/** The plan of the run: what to read, what it means, what to send, how to read it back. */
export const SPEC = Object.freeze({
    command: 'product-offline',
    path: '/product/tproduct/batchOffline',
    idKind: 'product_id',
    to: OFFLINE,
    toMeaning: 'this command only takes products off the shelf',
    fromChoices: [ON_SALE],
    operationPrefix: 'batch_offline',
    fields: batchFields,
    restorable: true,
    parse: (data, ctx) => parseBatchProductAnswer(data, ctx),
    async read(t, site, id) {
        const found = await readShelfRow(t, site, id);
        if (found === null) return { absent: true, detail: 'the stock list holds no such product; nothing is sent for it' };
        return { current: found.text, noChange: found.shelf === OFFLINE, ...(found.shelf === null ? { blocked: unlabelledBlock(found.row) } : {}) };
    },
    readBack: readShelfBack,
    extra: {
        platformFunction: '商品管理 › 下架 / 批量下架 (POST /product/tproduct/batchOffline)',
        evidence: { grade: 'B', wire: 'the request has not been seen on the wire', built: 'from the page\'s own front-end code', notSent: PAGE_ONLY_PARTS, unknown: HOST_MODAL_UNKNOWN },
        undo: 'restore is an agreement for fxg product-online; that request carries a client token this tool does not produce, so acceptance is unverified, and the page\'s own offline confirm warns that a product put on sale again needs to be submitted for review again (「商品再次上架售卖，需重新提交审核」), so the restore only relaunches a product that then reads check_status 7 (可直接上架)',
    },
});

/**
 * What a run that wrote says about its `restore`: an agreement for fxg product-online, which launches only a product that reads offline with check_status 7 when it runs. What check_status an offline
 * leaves is not known, so the way back is conditional (see the header); the note is there exactly when the result offers a restore.
 */
export const RESTORE_NOTE = 'the restore is an agreement for fxg product-online, which launches only a product that reads offline with check_status 7 (可直接上架) when it runs; what check_status an offline leaves is NOT known (the page\'s own offline confirm warns that a product put on sale again needs to be submitted for review again, 「商品再次上架售卖，需重新提交审核」): a product that then reads any other check_status is blocked by product-online (FAILED, nothing sent, the platform\'s numbers in the detail), so this way back holds only if each product reads check_status 7 now — read it (fxg product-status) before relying on the restore';

export async function run(opts, ctx) {
    const finished = await runShelfCommand(SPEC, opts, ctx);
    if (finished.result.restore.length > 0) finished.result.restoreNote = RESTORE_NOTE;
    return finished;
}

/** The fields and the request a run sends for these products (the preview shows the fields, the send encodes them). */
export const offlineFields = batchFields;
export const offlineRequest = (site, productIds, operationId) => goodsFormRequest(site, SPEC.path, batchFields(productIds, operationId));
