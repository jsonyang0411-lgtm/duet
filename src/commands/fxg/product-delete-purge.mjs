// `fxg product-purge` — 彻底删除: delete products from the recycle bin for good, the 回收站 tab's 「删除」 button (the platform's `complete_delete`). MODULE-MAP FX-03.
// WRITE: a preview unless --execute. IRREVERSIBLE: the page's own confirm says the product cannot be recovered and its review records are deleted with it.
//
// AVAILABILITY (2026-09-29): (1) registered-ready and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in
// shapes the page's code shows; (3) real execution: not authorized; (4) never executed on the platform, never read back there.
//
// EVIDENCE GRADE B for the request; the recycle-bin listing it depends on (before and after) is B too and has NEVER been seen on the wire. Read in the local script store (ffa-goods,
// 2026-09-29; raw character offsets; the shared mechanics and every citation of the request family are in product-shelf-common.mjs):
//   - the wrapper (async/50815.64301eb7.js @5779): `(0,i.bE)("/product/tproduct/completeDelete",{product_ids:r},{dataType:"formData"})` — POST, form body { product_ids } and NOTHING
//     else from the page (no channel type, no operation id); the single-row form (@6028) sends `{product_ids:[id]}`.
//   - the confirm (82625.e7e86b95.js `W` @7438; the row form 65890.aec4cd17.js `ny` @17631, title 「彻底删除」): 「确定彻底删除选中商品吗？删除后，商品将无法恢复且审核记录将同步删除。」 — then the page shows
//     「删除成功」 on a business code 0 and REFRESHES THE LIST; it never reads the answer's data. For a cross-border shop whose ware stock is locked (`lockWareStock`, set only for a cross-border
//     shop that the platform says supports it: async/95010.8f8b32b6.js @6412) the page first runs a check function with `{product_id, scene:2}` (goods-list-middle-bar.46b6623a.js @94401); that check is not made here.
//   - where the page offers it: the 回收站 tab only. The 批量 button `complete_delete` (label 「删除」, @94401) and the row action key `complete_delete` (14191.da444526.js @8128) belong to the
//     recycle bin's rows; the captured on-sale rows' operations (edit, offline, sale_channel, copy, switch_package, delete, limit_rule, link, preview, edit_record) have no such operation. So a
//     product that is not in the recycle bin is BLOCKED here (delete it first with `fxg product-delete`), and so is a row whose own operation list does not offer complete_delete: the
//     page draws a row's actions from that list and from nothing else (65890.aec4cd17.js: one action per entry of `operations`), so an entry that is not enabled (disable, hidden) or a list
//     that is there and has no such entry is the platform's own word that this row does not offer it — blocked in the platform's words, and nothing is sent, because a purge cannot be undone.
//     Only a row that carries no operation list at all says nothing, and that is not a refusal.
// Request: POST /product/tproduct/completeDelete?appid=1&_bid=ffa_goods, form body   product_ids[]=<id>&…&appid=1&_bid=ffa_goods.
//
// Answer. The page never reads it, so nothing is known: an answer that is not a list is not an anomaly (the read-back decides); a list that is there must be the per-product
// { product_id, code, msg } shape the sibling calls answer with, and is attributed like theirs.
//
// State and read-back. Before: the recycle bin's row ("in-recycle-bin" = a row with status 2). After: the recycle bin, then the stock list; "deleted" means NEITHER holds the product any
// more, and that is all it means — it is a read of two lists, not a proof that the platform destroyed anything. VERIFIED_SUCCESS needs exactly that, with a clean answer.
// NOT restorable, and it says so (restorable: false; the run's `restore` stays empty on purpose): nothing takes a purged product back. MAX_PRODUCTS is this tool's own ceiling.
//
// Not verified (needs one authorized real purge of a throwaway product, and the recycle bin read once): the request on the wire, the answer's shape, the 回收站 list request and its rows, that the
// read-back sees the change at once, and whether the purge also removes anything the two lists do not show.

import {
    DELETED, IN_BIN, MAX_PRODUCTS, NOT_SENT_HELP, PAGE_ONLY_PARTS, SHELF_OPTIONS, shelfHelpTail, binText, goodsFormRequest, idsOnlyFields, operationRefusal, parseBatchProductAnswer,
    readBinRow, readPlaceBack, readShelfRow, runShelfCommand,
} from './product-shelf-common.mjs';

export const options = { ...SHELF_OPTIONS };

export const help = `dy fxg product-purge — delete products from the recycle bin for good, 彻底删除 (WRITE: a preview unless --execute) — CANNOT BE UNDONE

  --product-id <a,b,…> the products (digits, all in the recycle bin), at most ${MAX_PRODUCTS}
  --from in-recycle-bin
                       (optional) the approved CURRENT state: a product that no longer reads it is not written (STATE_CONFLICT)
${shelfHelpTail('For this command "to" is "deleted" and "from" is empty or "in-recycle-bin".')}
Platform function: 商品管理 › 回收站 › 删除 (the platform's 彻底删除), POST /product/tproduct/completeDelete with the page's own form body (product_ids[] only), sent ONCE and never retried.
IRREVERSIBLE, in the platform's words (the page's confirm): 「删除后，商品将无法恢复且审核记录将同步删除」. There is no restore and none is promised: the run's restore stays empty on purpose.
Only a product that the recycle bin's listing holds (the goods list's 回收站 tab, status 2) is sent — that is where the page offers it; a product that is not there is blocked (delete it first
with \`fxg product-delete\`), one that no list holds is never sent, and a row whose own operation list marks complete_delete as not enabled, or has a list that does not offer it at all (the page
draws a row's actions from that list only), is blocked in the platform's words.
Read back afterwards from the recycle bin and the 库存管理 list: VERIFIED_SUCCESS only when neither holds the product any more (a read of two lists, not a proof of what the platform destroyed).
The page never reads this call's answer, so it is not known: an answer that is not a per-product list is not an error, and the read-back decides. The page transport is the way this write was
designed for (the page adds its signature and anti-forgery header); over HTTP it is unverified, so --transport http is refused. Outcomes: ACCEPTED_UNVERIFIED / OBSERVED_DESIRED_STATE /
INDETERMINATE mean read before acting; FAILED = the platform said no (its own words are kept); STATE_CONFLICT = the approved state no longer holds.
${NOT_SENT_HELP}Availability: registered and previewable; execution path verified offline against a fake platform; the request and the recycle-bin reads are built from the page's code (grade B) and have not
been seen on the wire; not executed on the platform.
`;

/** The plan of the run: what to read, what it means, what to send, how to read it back. */
export const SPEC = Object.freeze({
    command: 'product-purge',
    path: '/product/tproduct/completeDelete',
    idKind: 'product_id',
    to: DELETED,
    toMeaning: 'this command deletes products from the recycle bin for good, and cannot be undone',
    fromChoices: [IN_BIN],
    operationPrefix: null,
    fields: (ids) => idsOnlyFields(ids),
    restorable: false,
    parse: (data, ctx) => parseBatchProductAnswer(data, ctx, { listOptional: true }),
    async read(t, site, id) {
        const bin = await readBinRow(t, site, id);
        if (bin !== null) {
            const text = binText(bin);
            const blocked = text === IN_BIN ? operationRefusal(bin, 'complete_delete') : `the recycle-bin listing shows this product in a state this command does not handle: ${text}`;
            return { current: text, ...(blocked !== undefined ? { blocked } : {}) };
        }
        const found = await readShelfRow(t, site, id);
        if (found !== null) {
            return {
                current: found.text,
                blocked: 'the page offers 彻底删除 only for a product in the recycle bin, and this one is not in it; delete it first with fxg product-delete',
            };
        }
        return { absent: true, detail: 'neither the recycle bin nor the stock list holds this product; nothing is sent for it' };
    },
    readBack: readPlaceBack,
    extra: {
        platformFunction: '商品管理 › 回收站 › 删除 / 批量删除 (the platform\'s 彻底删除; POST /product/tproduct/completeDelete)',
        deletion: { kind: 'permanent deletion from the recycle bin', permanent: true, wayBack: 'none' },
        irreversible: true,
        evidence: { grade: 'B', wire: 'neither the request nor the recycle-bin listing has been seen on the wire', built: 'from the page\'s own front-end code', notSent: PAGE_ONLY_PARTS },
        undo: 'none: the platform says a purged product cannot be recovered and its review records are deleted with it; this tool promises no restore',
    },
});

export async function run(opts, ctx) {
    return runShelfCommand(SPEC, opts, ctx);
}

/** The fields and the request a run sends for these products (the preview shows the fields, the send encodes them). */
export const purgeFields = idsOnlyFields;
export const purgeRequest = (site, productIds) => goodsFormRequest(site, SPEC.path, idsOnlyFields(productIds));
