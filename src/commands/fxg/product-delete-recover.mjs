// `fxg product-recover` — 恢复: take products out of the recycle bin, the 回收站 tab's 「恢复」 button. MODULE-MAP FX-03. WRITE: a preview unless --execute.
// The platform does NOT put the product back where it was: it goes to the draft box (草稿箱), to be edited and published again.
//
// AVAILABILITY (2026-09-29): (1) registered-ready and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in
// shapes the page's code shows; (3) real execution: not authorized; (4) never executed on the platform, never read back there.
//
// EVIDENCE GRADE B for the request; the recycle-bin listing it depends on (before and after) is B too and has NEVER been seen on the wire. Read in the local script store (ffa-goods,
// 2026-09-29; raw character offsets; the shared mechanics and every citation of the request family are in product-shelf-common.mjs):
//   - the wrapper (async/50815.64301eb7.js @4741): `(0,i.bE)("/product/tproduct/batchRecover",{product_ids:t},{dataType:"formData"})` — POST, form body { product_ids } and NOTHING else from the page
//     (no channel type, no operation id); the single-row form (@4843) sends `{product_ids:[id]}` and throws `{msg}` when the first result's code is not 0.
//   - the confirm (82625.e7e86b95.js `I` @4238): 「恢复商品」 — 「确认恢复所选择的N个商品吗？恢复成功后请前往“草稿箱”中编辑商品，发布且审核通过后，商品可售卖。」; the answer's `data` goes to the
//     same per-product result handler as the shelf calls (`w` @2180: code 0 success, else the failure and its msg), with the label 「恢复」.
//   - where the page offers it: the 回收站 tab (the 批量 button `batch_recover`, label 「恢复」, goods-list-middle-bar.46b6623a.js @94811; the row action key `recover`, 14191.da444526.js @8128).
// Request: POST /product/tproduct/batchRecover?appid=1&_bid=ffa_goods, form body   product_ids[]=<id>&…&appid=1&_bid=ffa_goods.
//
// Answer. The page reads `data` as a LIST of per-product results { product_id, code, msg }; a product the answer does not mention stays ACCEPTED_UNVERIFIED and the read-back decides.
//
// State and read-back. Before: the recycle bin's row ("in-recycle-bin" = a row with status 2); a product the recycle bin does not hold is never sent, and a row whose own operation list
// does not offer `recover` is blocked in the platform's words: an entry that is not enabled (disable, hidden), or a list that is there and has no such entry — the page draws a row's actions
// from that list and from nothing else (65890.aec4cd17.js: one action per entry of `operations`). A row that carries no operation list at all says nothing, and that is not a refusal. After: the recycle bin again — "not-in-recycle-bin" means the listing no longer holds it, and THAT IS ALL IT MEANS: the
// draft box is not read (its list request has not been seen), so where the product went is what the platform's confirm says, not something this command observed.
// Not restorable by this tool (restorable: false): this tool has no way to put a draft back into the recycle bin, and the platform's own draft delete is no way back either — the page's confirm says a deleted
// draft cannot be recovered (82625.e7e86b95.js `G` @8051: 「确定删除所选的N个草稿么？草稿删除后将无法恢复。」). MAX_PRODUCTS is this tool's own ceiling.
//
// Not verified (needs one authorized real recover of a throwaway product, and the recycle bin read once): the request on the wire, the answer's shape, the 回收站 list request and its rows, the
// draft box, and that the read-back sees the change at once.

import {
    IN_BIN, MAX_PRODUCTS, NOT_IN_BIN, NOT_SENT_HELP, PAGE_ONLY_PARTS, SHELF_OPTIONS, shelfHelpTail, binText, goodsFormRequest, idsOnlyFields, operationRefusal, parseBatchProductAnswer,
    readBinRow, runShelfCommand,
} from './product-shelf-common.mjs';

export const options = { ...SHELF_OPTIONS };

export const help = `dy fxg product-recover — take products out of the recycle bin, 恢复 (WRITE: a preview unless --execute)

  --product-id <a,b,…> the products (digits, all in the recycle bin), at most ${MAX_PRODUCTS}
  --from in-recycle-bin
                       (optional) the approved CURRENT state: a product that no longer reads it is not written (STATE_CONFLICT)
${shelfHelpTail('For this command "to" is "not-in-recycle-bin" and "from" is empty or "in-recycle-bin".')}
Platform function: 商品管理 › 回收站 › 恢复, POST /product/tproduct/batchRecover with the page's own form body (product_ids[] only), sent ONCE and never retried. The platform does not put the
product back where it was: the page's confirm says to go to the 草稿箱 afterwards, edit the product and publish it again; it can be sold once that is published and has passed review.
Only a product that the recycle bin's listing holds (the goods list's 回收站 tab, status 2) is sent; one that is not there is never sent, and a row whose own operation list marks recover as not
enabled, or has a list that does not offer it at all (the page draws a row's actions from that list only), is blocked in the platform's words. Read back afterwards from the recycle bin: VERIFIED_SUCCESS only when the listing no longer holds the product — the 草稿箱 is not read, so where
the product went is the platform's word, not something this command saw.
Not restorable by this tool: the run's restore stays empty on purpose. The page transport is the way this write was designed for (the page adds its signature and anti-forgery header); over HTTP
it is unverified, so --transport http is refused. Outcomes: ACCEPTED_UNVERIFIED / OBSERVED_DESIRED_STATE / INDETERMINATE mean read before acting; FAILED = the platform said no (its own words are
kept); STATE_CONFLICT = the approved state no longer holds.
${NOT_SENT_HELP}Availability: registered and previewable; execution path verified offline against a fake platform; the request and the recycle-bin reads are built from the page's code (grade B) and have not
been seen on the wire; not executed on the platform.
`;

/** The plan of the run: what to read, what it means, what to send, how to read it back. */
export const SPEC = Object.freeze({
    command: 'product-recover',
    path: '/product/tproduct/batchRecover',
    idKind: 'product_id',
    to: NOT_IN_BIN,
    toMeaning: 'this command takes products out of the recycle bin; the platform puts them in the draft box',
    fromChoices: [IN_BIN],
    operationPrefix: null,
    fields: (ids) => idsOnlyFields(ids),
    restorable: false,
    parse: (data, ctx) => parseBatchProductAnswer(data, ctx),
    async read(t, site, id) {
        const bin = await readBinRow(t, site, id);
        if (bin === null) return { absent: true, detail: 'the recycle bin holds no such product; nothing is sent for it' };
        const text = binText(bin);
        const blocked = text === IN_BIN ? operationRefusal(bin, 'recover') : `the recycle-bin listing shows this product in a state this command does not handle: ${text}`;
        return { current: text, ...(blocked !== undefined ? { blocked } : {}) };
    },
    async readBack(t, site, id) {
        const bin = await readBinRow(t, site, id);
        return bin === null ? NOT_IN_BIN : binText(bin);
    },
    extra: {
        platformFunction: '商品管理 › 回收站 › 恢复 (POST /product/tproduct/batchRecover): the product goes to the draft box',
        deletion: { kind: 'take out of the recycle bin', permanent: false, wayBack: 'none by this tool' },
        readBackLimit: 'the recycle bin is read; the draft box is not, so where the product went is the platform\'s word, not observed',
        evidence: { grade: 'B', wire: 'neither the request nor the recycle-bin listing has been seen on the wire', built: 'from the page\'s own front-end code', notSent: PAGE_ONLY_PARTS },
        undo: 'not restorable by this tool: the product is a draft afterwards, and this tool has no way to put it back into the recycle bin; the platform\'s own draft delete is stated as unrecoverable (「草稿删除后将无法恢复」), so it is not a way back',
    },
});

export async function run(opts, ctx) {
    return runShelfCommand(SPEC, opts, ctx);
}

/** The fields and the request a run sends for these products (the preview shows the fields, the send encodes them). */
export const recoverFields = idsOnlyFields;
export const recoverRequest = (site, productIds) => goodsFormRequest(site, SPEC.path, idsOnlyFields(productIds));
