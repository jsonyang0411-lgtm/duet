// `compass follow-product` (WRITE): follow one product (重点关注商品) in 罗盘 — CP-06.W01. The way back is `compass unfollow-product`.
//
// PLATFORM FUNCTION: 罗盘 › 商品 › 商品列表 (page /shop/commodity/product-list), the star in the 关注商品 column of a product row that is not
// followed. STATE CHANGE the platform makes: the product becomes a followed product (row cell product_info.is_tracked_value "1"; the
// page then lists it under the 关注商品 tab, product_tab 5 in its enum). Nothing else changes: no price, stock, listing or campaign.
// It is NOT a delete and the product is not touched; the follow can be taken back with unfollow-product (the star toggles).
//
// AVAILABILITY (four separate levels): (1) registration-ready and previewable — options, help, preview and tests pass; (2) execution path
// verified OFFLINE — identity precheck, one send, per-target verdict, independent read-back, restore — against a stand-in platform that
// answers only in the shapes the page's code shows; (3) real execution authorized: no; (4) really executed and independently read
// back: no. EVIDENCE GRADE of the request: B (built from the page's own front-end code, cited below); no write was seen on the wire.
//
// THE REQUEST, as the page's code builds it (public bundles, 2026-09-29, through the local bundle store):
//   Click handler of the star in the 关注商品 column of 商品列表 (compass/merchandise/static/js/async/shop_product_list.7c16de40.js @26160):
//     onClick:function(){lc(!0),(1===Number(r)?Z.xWW:Z.Cl_)({product_id:null!=a?a:""}).then(function(e){var l=e.data;
//       (null==l?void 0:l.success)?1===Number(r)?…info("已取消关注"):…success("关注成功，可在关注商品内查看"):…error({content:null==l?void 0:l.msg
//   where `a` is the row's product_info.product_id_value (a string) and `r` its product_info.is_tracked_value; `Z=t(51788)`, and in that
//   module (316.178c2d49.js, exports @9214) `Cl_` is `lk`, the binding of
//     `s("/compass_api/shop/product_card/common/add_focus_product","POST",{caught:!1,silent:!1})` (@25867)
//   (`xWW` is `lR`, delete_focus_product: unfollow-product). So: POST /compass_api/shop/product_card/common/add_focus_product, body
//   {"product_id":"<id>"} as JSON (the page adds `_lid`, the page SDK the signature and the anti-forgery header), headers
//   x-e2e-platform: compass and Agw-Js-Conv: str, Content-Type application/json (write-common.mjs). The page reads the answer's data.success
//   (truthy = done) and data.msg (the refusal text): write-common.mjs parseSuccessFlag. After the call the page reloads the list — the list
//   is where the change is read back. The page takes ONE product per request, so this command takes one product per run (maxTargets 1).
//
// THE READ (pre-read, conflict re-read, read-back): product-tracking.mjs — the product-list request with key_word = the id, the row's
// is_tracked_value ("1" followed; "" / "0" not followed). Its evidence is weaker than the write's: the answer shape is the captured
// product list, the search-by-id behaviour and the value "1" come from the page's code and were never seen in an answer.
// The WINDOW of those reads is the 商品列表 page's date picker's since 2026-10-10 (follow-common.mjs: the configuration is read first, once per run, and the reads share the window it gives; the write is untouched).
//
// WHAT IS NOT KNOWN (each is a line of the evidence request): the Content-Type on the wire; the answer's exact shape (success answers were
// never seen); what the platform says for a product that is already followed or that is not the shop's; whether the list shows the change
// immediately; whether the platform limits how many products can be followed (the page shows no limit).
//
// RESTORE: reversible — `unfollow-product` with { id, to: not-followed, from: followed }, which is exactly the restore entry of this run.
// HTTP: never allowed for this command (unverified for writes).

import { runFollow, ADD_PATH, FOLLOW_OPTIONS, WINDOW_HELP } from './follow-common.mjs';
import { AGREEMENT_HELP, WRITE_HELP } from '../../write-command.mjs';
import { TRANSPORT_HELP } from '../../transports.mjs';

export { ADD_PATH };
export const options = FOLLOW_OPTIONS;

export const help = `dy compass follow-product — follow one product (重点关注商品, the star in 罗盘 商品列表) (WRITE: a preview unless --execute)

  --id <productId>     the product to follow (digits; ONE product per run, as the page's request takes one)
  --from <state>       optional: the state you approved it in — not-followed | followed. A product that reads differently now is
                       STATE_CONFLICT and nothing is sent.
${AGREEMENT_HELP}                       (one target, "to": "followed"; "from": not-followed | followed)
${WRITE_HELP}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function: 罗盘 › 商品 › 商品列表 (/shop/commodity/product-list), the star in the 关注商品 column of a row that is not followed:
POST /compass_api/shop/product_card/common/add_focus_product with the body {"product_id": "<id>"}. State change: the product becomes
followed (重点关注商品); nothing else (no price, stock, listing or campaign) is touched, and it is not a delete. Before anything it READS the
product (商品列表 searched by its id, the 近7天 window: is_tracked_value), and after the write it reads it again; the outcome is decided from
that read-back, never from the platform's acknowledgement alone: VERIFIED_SUCCESS (acknowledged and read back as followed),
NO_CHANGE_NEEDED (already followed), STATE_CONFLICT (not in the state you approved), FAILED (the platform refused, its own words are in
detail; or nothing was sent), ACCEPTED_UNVERIFIED (acknowledged, the read-back does not show it), OBSERVED_DESIRED_STATE / INDETERMINATE
(the answer was lost or unreadable — read the product before acting). A product the list does not show is "not found" and is never sent.
A write is sent once and never retried.
${WINDOW_HELP}
Restore: reversible — dy compass unfollow-product takes this run's restore entry as its agreement ({ id, to: not-followed, from: followed }).
Transport: the page transport is the way this write was designed for (the page adds its signature and anti-forgery header); over HTTP
the write is unverified, so --transport http is refused for it.
Status: registration-ready, previewable, the execution path verified offline against a stand-in platform; real execution not authorized and
never done. Evidence: the request is built from the page's own front-end code (grade B) and was never seen on the wire; the search by id,
the value "1" of is_tracked_value and the answer's shape were never seen in an answer.
`;

export async function run(opts, ctx) {
    return runFollow(opts, ctx, {
        command: 'follow-product', path: ADD_PATH, endpointName: 'add_focus_product',
        want: 'followed', other: 'not-followed', otherCommand: 'unfollow-product',
    });
}
