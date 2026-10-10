// `compass unfollow-product` (WRITE): stop following one product (取消关注商品) in 罗盘 — CP-06.W02. The way back is `compass follow-product`.
//
// PLATFORM FUNCTION: 罗盘 › 商品 › 商品列表 (page /shop/commodity/product-list), the star in the 关注商品 column of a product row that IS
// followed. The platform names the endpoint delete_focus_product; what it does is take the product out of the followed set
// (row cell product_info.is_tracked_value goes back to "" / "0"; the page's own message is 「已取消关注」). It does NOT delete the
// product and touches nothing else (no price, stock, listing or campaign): "delete" is the platform's word for removing the follow.
// Nothing is lost by it — following again brings the product back into the 关注商品 tab — so this command's restore is follow-product.
//
// AVAILABILITY (four separate levels): (1) registration-ready and previewable; (2) execution path verified OFFLINE against a stand-in
// platform that answers only in the shapes the page's code shows; (3) real execution authorized: no; (4) really executed and independently
// read back: no. EVIDENCE GRADE of the request: B (built from the page's own front-end code, cited below); no write was seen on the wire.
//
// THE REQUEST, as the page's code builds it (public bundles, 2026-09-29, through the local bundle store): the same click handler as
// follow-product (compass/merchandise/static/js/async/shop_product_list.7c16de40.js @26160),
//     onClick:function(){lc(!0),(1===Number(r)?Z.xWW:Z.Cl_)({product_id:null!=a?a:""}).then(function(e){var l=e.data;
//       (null==l?void 0:l.success)?1===Number(r)?…info("已取消关注"):…success("关注成功，可在关注商品内查看"):…error({content:null==l?void 0:l.msg
// with `r` the row's is_tracked_value: 1 (followed) → `Z.xWW`, otherwise `Z.Cl_` (follow-product). In module 51788 of
// 316.178c2d49.js `xWW` is `lR` (export table @9214: `xWW:function(){return lR}`), the binding of
//     `s("/compass_api/shop/product_card/common/delete_focus_product","POST",{caught:!1,silent:!1})` (@25867, right after add_focus_product)
// So: POST /compass_api/shop/product_card/common/delete_focus_product, body {"product_id":"<id>"} as JSON — the very same body as the
// follow (the page adds `_lid`, the SDK the signature and the anti-forgery header), headers x-e2e-platform: compass and Agw-Js-Conv: str,
// Content-Type application/json (write-common.mjs). The answer is read like the follow's: data.success (truthy = done) and data.msg.
// One product per request, so one product per run (maxTargets 1).
//
// THE READ (pre-read, conflict re-read, read-back): product-tracking.mjs, exactly as for follow-product: the product-list request with
// key_word = the id, the row's is_tracked_value; after a successful unfollow it must read "" or "0" (not-followed).
// The WINDOW of those reads is the 商品列表 page's date picker's since 2026-10-10 (follow-common.mjs: the configuration is read first, once per run, and the reads share the window it gives; the write is untouched).
//
// WHAT IS NOT KNOWN: the Content-Type on the wire; the answer's shape (never seen); what the platform says for a product that is not
// followed; whether the list shows the change immediately; the search by id and the value "1" of is_tracked_value were never seen in an
// answer (the 20 captured rows all had "").
//
// RESTORE: reversible — `follow-product` with { id, to: followed, from: not-followed }, which is exactly the restore entry of this run.
// HTTP: never allowed for this command (unverified for writes).

import { runFollow, DELETE_PATH, FOLLOW_OPTIONS, WINDOW_HELP } from './follow-common.mjs';
import { AGREEMENT_HELP, WRITE_HELP } from '../../write-command.mjs';
import { TRANSPORT_HELP } from '../../transports.mjs';

export { DELETE_PATH };
export const options = FOLLOW_OPTIONS;

export const help = `dy compass unfollow-product — stop following one product (取消关注商品, the star in 罗盘 商品列表; the platform's delete_focus_product) (WRITE: a preview unless --execute)

  --id <productId>     the product to unfollow (digits; ONE product per run, as the page's request takes one)
  --from <state>       optional: the state you approved it in — followed | not-followed. A product that reads differently now is
                       STATE_CONFLICT and nothing is sent.
${AGREEMENT_HELP}                       (one target, "to": "not-followed"; "from": followed | not-followed)
${WRITE_HELP}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function: 罗盘 › 商品 › 商品列表 (/shop/commodity/product-list), the star in the 关注商品 column of a row that is followed:
POST /compass_api/shop/product_card/common/delete_focus_product with the body {"product_id": "<id>"}. State change: the product is taken
out of the followed set (the page says 已取消关注). The endpoint's name says "delete", but only the FOLLOW is removed: the product itself, its
price, stock, listing and campaigns are not touched. Before anything it READS the product (商品列表 searched by its id, the 近7天 window:
is_tracked_value), and after the write it reads it again; the outcome is decided from that read-back, never from the platform's
acknowledgement alone: VERIFIED_SUCCESS (acknowledged and read back as not followed), NO_CHANGE_NEEDED (already not followed),
STATE_CONFLICT, FAILED, ACCEPTED_UNVERIFIED, OBSERVED_DESIRED_STATE / INDETERMINATE (as for follow-product). A product the list does not
show is "not found" and is never sent. A write is sent once and never retried.
${WINDOW_HELP}
Restore: reversible — dy compass follow-product takes this run's restore entry as its agreement ({ id, to: followed, from: not-followed }).
Transport: page transport only; --transport http is refused (HTTP writes are unverified).
Status: registration-ready, previewable, the execution path verified offline against a stand-in platform; real execution not authorized and
never done. Evidence: the request is built from the page's own front-end code (grade B) and was never seen on the wire; the search by id,
the value "1" of is_tracked_value and the answer's shape were never seen in an answer.
`;

export async function run(opts, ctx) {
    return runFollow(opts, ctx, {
        command: 'unfollow-product', path: DELETE_PATH, endpointName: 'delete_focus_product',
        want: 'not-followed', other: 'followed', otherCommand: 'follow-product',
    });
}
