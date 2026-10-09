// `fxg product-delete` — 删除: move products to the recycle bin (回收站), the 商品管理 page's 「删除」 (row) / 「批量删除」 (batch) button. MODULE-MAP FX-03.
// WRITE: a preview unless --execute. NOT an off-shelf (`fxg product-offline`) and NOT the permanent deletion (`fxg product-purge`).
//
// AVAILABILITY (2026-09-29): (1) registered-ready and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in
// shapes the page's code shows; (3) real execution: not authorized; (4) never executed on the platform, never read back there.
//
// EVIDENCE GRADE B for the request; the read-back through the recycle-bin listing is B too and has NEVER been seen on the wire. Read in the local script store (ffa-goods,
// 2026-09-29; raw character offsets; the shared mechanics and every citation of the request family are in product-shelf-common.mjs):
//   - the wrapper (async/50815.64301eb7.js @4957): `(0,i.bE)("/product/tproduct/batchDelete",(0,o._)({product_ids:t},r),{dataType:"formData"})` — POST, form body { product_ids, ...extra }.
//   - the extra: `Pw(operationId)` = `{channel_type:"10", operation_id}`; the list's 「批量删除」 button makes the id, `H5("batch_delete")` (goods-list-middle-bar.46b6623a.js @94306),
//     and calls the delete hook (82625.e7e86b95.js `S` @4976 → `(0,g.iY)(d,(0,N.Pw)(i))` (`d` the selected ids, `i` the operation id)). The row's own 「删除」 (65890.aec4cd17.js `ni` @13261) sends only { product_ids: [id] }
//     — no channel type and no operation id; this command sends the batch shape, like the batch button does for any selection of one or more rows.
//   - what the platform says it does (82625 `S` @4976, 65890 `ni` @13261): the confirm dialog 「确定删除商品？」 says 「商品将迁移至「回收站」列表中」; a prize product (奖品) is deleted for
//     good by this same request (「奖品将彻底删除」); a shop of the instant-retail kind also deletes the sub-products of its stores afterwards (`sync_type:"delete"`, a second request that is
//     NOT made here). The dialog also warns: a product in a group-buy can no longer be bought there, a product with a running ad plan takes that plan offline (「引流计划会下线」), and
//     the combination products bound to a deleted sub-product are deleted with it. These are UI confirmations the caller owns; the tool adds no gate.
//   - the recycle bin: the goods list's 回收站 tab (status 2 in the page's own enum: 420.692e619a.js @3219 {在线:0, 下线:1, 删除:2, 彻底删除:-2}). Its request is the page's `ec` (75102.7c02e520.js @9553):
//     tab "deleted", status 2, check_status "", is_online "", product id wrapped as [id]. The recycle bin has its own row actions (恢复 / 彻底删除), so a deleted product can be taken out
//     again — `fxg product-recover` — but the platform puts it in the DRAFT BOX (草稿箱) to be edited and published again, not back where it was.
//   - the prize product, and what this command does NOT know about it. The page decides the confirm's wording from the goods-list ROW (`n.some(is_prize)` in 82625 `S` @4976, `n.is_prize` in 65890 `ni` @13261; the row
//     dialog says 「您确定要删除该奖品吗？删除后奖品不可恢复」). The captured goods-list rows (on-sale tab, 18 of 18) carry `is_prize` (a boolean), `with_ad`, `promotions`, `package_product_list` and `sync_store_num`;
//     the 库存管理 rows this command reads (10 of 10 captured) carry none of them. So the command cannot tell whether a product is a prize product, and it does not claim to: `deletion.permanent` is null
//     (not known), every preview row and the result's note carry the caveat, and a product that neither list holds after the delete reads as ACCEPTED_UNVERIFIED with the read-back limit spelled out. Reading `is_prize`
//     before the write needs the goods list asked for ONE product on the tab the product is on (the on-sale tab request is captured; the `product_id[]` filter on it, and the offline tab's request, are not seen on the wire: E-11).
// Request: POST /product/tproduct/batchDelete?appid=1&_bid=ffa_goods, form body
//   product_ids[]=<id>&…&channel_type=10&operation_id=batch_delete_<ms>_<12hex-6hex-12hex>&appid=1&_bid=ffa_goods.
//
// Answer. The page reads `data` as a LIST of per-product results { product_id, code, msg } (82625 `w` @2180: code 0 is a success). A product the answer does not mention stays
// ACCEPTED_UNVERIFIED and the read-back decides.
//
// State and read-back. Before: the 库存管理 list's row (`fxg product-status`: on-sale / offline, the page's labels); a product the stock list does not hold is looked for in the recycle bin
// (already in it: NO_CHANGE_NEEDED). After: the recycle bin first ("in-recycle-bin" = a row with status 2 in the 回收站 listing), then the stock list (unchanged), nothing (null). VERIFIED_SUCCESS
// needs the recycle-bin row. NOT restorable by this tool (restorable: false): the way back is `fxg product-recover`, and it does not restore the previous state (a draft).
// MAX_PRODUCTS is this tool's own ceiling, not a platform rule.
//
// Not verified (needs the operator's delete captured, and the recycle bin read once): the request on the wire, the answer's shape, the 回收站 list request and its rows (the row shape is the
// captured on-sale list's; an empty answer of this list has never been seen — a platform error for "nothing found" would make the read-back fail, and the target stays ACCEPTED_UNVERIFIED),
// that the read-back sees the change at once, the product_id_name_list filter of the stock reader, and what a prize product or a store sub-product does.

import {
    IN_BIN, MAX_PRODUCTS, NOT_SENT_HELP, OFFLINE, ON_SALE, PAGE_ONLY_PARTS, SHELF_OPTIONS, shelfHelpTail, batchFields, binText, goodsFormRequest, parseBatchProductAnswer, readBinRow,
    readPlaceBack, readShelfRow, runShelfCommand, unlabelledBlock,
} from './product-shelf-common.mjs';

export const options = { ...SHELF_OPTIONS };

export const help = `dy fxg product-delete — move products to the recycle bin, 删除 (WRITE: a preview unless --execute)

  --product-id <a,b,…> the products (digits), at most ${MAX_PRODUCTS}
  --from on-sale|offline
                       (optional) the approved CURRENT state: a product that no longer reads it is not written (STATE_CONFLICT)
${shelfHelpTail('For this command "to" is "in-recycle-bin" and "from" is empty, "on-sale" or "offline".')}
Platform function: 商品管理 › 删除 / 批量删除, POST /product/tproduct/batchDelete with the page's own form body (product_ids[], channel_type 10, a fresh operation_id), sent ONCE and never
retried. It is a DELETE in the platform's words (the page's confirm: 商品将迁移至「回收站」列表中): the product leaves the shop's lists and sits in the 回收站 — it is not an off-shelf
(fxg product-offline) and not the permanent deletion (fxg product-purge). A prize product (奖品) is deleted for good by this same request (the page's confirm says so). A product in a
group-buy can no longer be bought there, a product with a running ad plan takes that plan offline, and the combination products bound to a deleted sub-product are deleted with it, as the
page's own confirm text says; the tool adds no gate and sends nothing for instant-retail store sub-products.
MIND THAT this command does not read is_prize, so it cannot tell whether a product is one: the result says deletion.permanent is null (not known: false for an ordinary product, true for a prize
product), every preview row carries that caveat, and a product that neither list holds after the delete is what a prize product looks like (ACCEPTED_UNVERIFIED, never a success).
Every product is read first (the 库存管理 list, as \`fxg product-status\`: on-sale = status 0 and check_status 3, offline = status 1; a product in a state the page calls 未知 is never
sent; one only the recycle bin holds is NO_CHANGE_NEEDED; one nothing holds is never sent) and read back afterwards from the recycle-bin listing (the goods list's 回收站 tab, status 2):
VERIFIED_SUCCESS only when that listing holds the product.
NOT restorable by this tool: the run's restore stays empty on purpose. The way back is \`fxg product-recover\`, which moves the product to the 草稿箱 (a draft to edit and publish again), not
back to its previous shelf state.
The page transport is the way this write was designed for (the page adds its signature and anti-forgery header); over HTTP it is unverified, so --transport http is refused. Outcomes:
ACCEPTED_UNVERIFIED / OBSERVED_DESIRED_STATE / INDETERMINATE mean read the product before acting; FAILED = the platform said no (its own words are kept); STATE_CONFLICT = the approved state
no longer holds.
${NOT_SENT_HELP}Availability: registered and previewable; execution path verified offline against a fake platform; the request and the recycle-bin read-back are built from the page's code (grade B) and have
not been seen on the wire; not executed on the platform.
`;

/** The plan of the run: what to read, what it means, what to send, how to read it back. */
export const SPEC = Object.freeze({
    command: 'product-delete',
    path: '/product/tproduct/batchDelete',
    idKind: 'product_id',
    to: IN_BIN,
    toMeaning: 'this command moves products to the recycle bin; it does not delete them for good (fxg product-purge) and does not take them off the shelf (fxg product-offline)',
    fromChoices: [ON_SALE, OFFLINE],
    operationPrefix: 'batch_delete',
    fields: batchFields,
    restorable: false,
    previewNote: 'a prize product (奖品) is deleted for good by this request and cannot be recovered; this command does not read is_prize, so it cannot tell whether this product is one',
    noteSuffix: 'A prize product (奖品) is deleted for good by this request (the page\'s confirm: 「奖品将彻底删除」); this command does not read is_prize, so it cannot tell whether a product is one, and deletion.permanent is null for that reason, not false.',
    parse: (data, ctx) => parseBatchProductAnswer(data, ctx),
    async read(t, site, id) {
        const found = await readShelfRow(t, site, id);
        // a stock-list row whose status is the page's 删除 (2) is a product in the recycle bin already (420.692e619a.js @3219): nothing to delete
        if (found !== null && found.row.status === 2) return { current: IN_BIN, noChange: true };
        if (found !== null) return { current: found.text, ...(found.shelf === null ? { blocked: unlabelledBlock(found.row) } : {}) };
        const bin = await readBinRow(t, site, id);
        if (bin === null) return { absent: true, detail: 'neither the stock list nor the recycle bin holds this product; nothing is sent for it' };
        const text = binText(bin);
        return text === IN_BIN
            ? { current: text, noChange: true }
            : { current: text, blocked: `the recycle-bin listing shows this product in a state this command does not handle: ${text}` };
    },
    readBack: readPlaceBack,
    extra: {
        platformFunction: '商品管理 › 删除 / 批量删除 (POST /product/tproduct/batchDelete): moves the product to the recycle bin',
        deletion: {
            kind: 'move to the recycle bin (the platform\'s 删除)',
            permanent: null,
            permanentNote: 'not known for a given product: false for an ordinary product (it sits in the recycle bin), true for a prize product (奖品), which the platform\'s own confirm says this same request deletes for good; this command does not read is_prize, so it cannot tell which the product is',
            wayBack: 'fxg product-recover (to the draft box, not to the previous state) — only for a product that went to the recycle bin; a prize product deleted for good has none',
        },
        readBackLimit: 'the read-back looks in the recycle bin and then the stock list; a product that neither the recycle bin nor the stock list holds after the delete is ACCEPTED_UNVERIFIED, not a success — it is what a prize product deleted for good looks like, and also what an unreadable list would look like: read the shop\'s 商品管理 page before acting',
        evidence: { grade: 'B', wire: 'neither the request nor the recycle-bin listing has been seen on the wire', built: 'from the page\'s own front-end code', notSent: PAGE_ONLY_PARTS },
        undo: 'not restorable by this tool: fxg product-recover moves the product to the draft box (a draft to edit and publish again), not back to its previous shelf state; a prize product (奖品) is deleted for good by this request and has no way back',
    },
});

export async function run(opts, ctx) {
    return runShelfCommand(SPEC, opts, ctx);
}

/** The fields and the request a run sends for these products (the preview shows the fields, the send encodes them). */
export const deleteFields = batchFields;
export const deleteRequest = (site, productIds, operationId) => goodsFormRequest(site, SPEC.path, batchFields(productIds, operationId));
