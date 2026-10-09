// `fxg product-online` — 上架: put offline products back on the shelf, the 商品管理 page's 「上架」 (row) / 「批量上架」 (batch) button. MODULE-MAP FX-03.
// WRITE: a preview unless --execute.
//
// AVAILABILITY (2026-09-29, the token option 2026-09-30): (1) registered-ready and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that
// answers only in shapes the page's code shows; (3) real execution: not authorized; (4) never executed on the platform. One piece is missing BY DEFAULT and its effect is UNKNOWN: the
// page adds `request_extra` to this request (see "The client token" below), and this tool does not unless --with-request-extra is given.
//
// EVIDENCE GRADE B for the path, the method, the body keys and the pre-check; the acceptance of the request without `request_extra` is not established at all. Read in the
// local script store (ffa-goods, 2026-09-29; raw character offsets; the shared mechanics and every citation of the request family are in product-shelf-common.mjs):
//   - the wrapper (async/50815.64301eb7.js @4610): `(0,i.bE)("/product/tproduct/batchLaunchProduct",(0,o._)({product_ids:t},r,h(t)),{dataType:"formData"})` — POST, form body
//     { product_ids: [ids], ...extra, ...h(ids) }, where `h` is the client token (below).
//   - the extra: `Pw(operationId)` = `{channel_type:"10", operation_id}`; the list's 「批量上架」 button makes the id once per click, `H5("batch_online")`
//     (goods-list-middle-bar.46b6623a.js @93610), runs the platform's pre-check with it, asks for the confirmation and calls the batch hook with it
//     (82625.e7e86b95.js `T` @3180 → `(0,g.cp)(ids, r)`). That is the page's OWN confirm dialog: the confirmation (82625 `F` @8784, the branch at @11615) is first offered to a
//     `renderShelveOrOffModal` the list's HOST may supply — `g&&!1!==g({operation:"batchShelve",…,onClickOk:function(n){return T(t,i,a,J(n))}})` — and when that returns anything but false it replaces the dialog
//     and the request's extras are `J(n)` of whatever its onClickOk passes (HOST_MODAL_UNKNOWN in product-shelf-common.mjs). No script of the store provides that function, so the extras above are what the
//     page's own dialog adds; whether the standard list uses a host dialog, and what it would add, is NOT known.
//   - the pre-check (goods-list-middle-bar `M8` → async/95010.8f8b32b6.js `f` @3019 → 50815 `I` @6217): POST /product/tproduct/canOnline (JSON: no `dataType`) with
//     { product_ids, channel_type, operation_id }; the page reads `data.limit_reason` ({ limit_title, limit_text, button_text, canel_button_text, can_continue, url_path,
//     new_page }): when it is there the page shows the platform's words in a dialog and only goes on if the operator clicks through (`can_continue`); without it the launch goes on.
//     This command runs the same check just before the write (a run only; a preview sends no POST) and treats ANY `limit_reason` as a refusal of the whole batch, in the
//     platform's words — a tool cannot click a dialog, and the caller decides what to do about the reason. An answer of a shape nobody knows, a business refusal or a failed request ends the batch
//     too (STATE_CONFLICT, "the pre-send check could not complete": the check could not be read, so nothing is sent). The check is a POST that goes out on EVERY real run before the launch; it is a read
//     in this tool's accounting (the ledger calls it a request, `platformRequests` counts it, `platformWrites` does not) and nothing shows it is one on the platform: it has never been seen on the wire, and
//     whether it has side effects (the page sends it as the step before a launch) is NOT known.
//   - the states (420.692e619a.js @2325, @3219): status 1 = 下线; check_status 7 = 可直接上架. The page's single-row dialog for a status-1 product says launching a check_status 7
//     product is 「立即上架」 and goes "直接进入售卖中列表", while any other offline product is 「提交审核」 (65890.aec4cd17.js @6610). This command therefore launches only a
//     product that reads status 1 with check_status 7 ("offline" here) and reads back "on-sale" (status 0 with check_status 3, the 库存管理 label 售卖中). Every other state is
//     blocked with the platform's own numbers and the page's names for them. That is this tool's own policy, not a different platform flow: the row dialog only changes its button
//     text and success message between the two cases (65890 @6610) and both call the same request, so the page's row button launches a product that is not check_status 7 with that request too,
//     and its dialog then calls that 提交审核; this command does not send it (what the platform does with it is the platform's, and would read back as a state that is neither the previous nor
//     the requested one).
//   - THE ROW BUTTON IS NOT THIS REQUEST (corrected 2026-09-30; the first reading took the row's local `E` for the batch wrapper). The row's 「上架」 (async/65890.aec4cd17.js, handler `nc` @5921) calls
//     `(0,W.v)(n,t,(0,X.Pw)(O,o))` (@8445: the product id, `overwritePayType`, the operation id and the extras) with the operation id `H5("single_online")` (@6604) and `overwritePayType = pay_type !== 在线支付` (@6339): module 50815's
//     `launchProduct` (@6275, `(0,i.bE)("/product/tproduct/launchProduct",(0,o._)({product_id:t,overwrite_pay_type:r},n,h([t])))` — a JSON POST, the same client token `h`), and it does not run the canOnline
//     check. The list's 「批量上架」 button — whose request THIS command copies — is the batch hook (82625.e7e86b95.js `T` @3180: `(0,g.cp)(ids, r)` = batchLaunchProduct, form body, after canOnline).
//     Both are the page's own launches. This command sends the batch one for any selection of one or more products; the row request is a second grade-B request (it also needs the goods-list row's
//     `pay_type`, which the stock list does not carry) and is NOT implemented. The offline, delete, recover and purge of the ROW are the same requests as the batch's (`batchOffline` @4110 with
//     `product_ids:[id]`, `batchDelete`, `batchRecover`, `completeDelete`).
// Request: POST /product/tproduct/batchLaunchProduct?appid=1&_bid=ffa_goods, form body
//   product_ids[]=<id>&…&channel_type=10&operation_id=batch_online_<ms>_<12hex-6hex-12hex>&appid=1&_bid=ffa_goods   (WITHOUT the page's request_extra)
//
// The client token. The page's request always carries a token its own code computes just before sending (50815 `h` @4372: `request_extra: {…}`, or the marker
// `_signError: "1"` when that routine throws). It is a client-side request token; BY DEFAULT this tool does not compute it and never imitates the marker — a run sends what the
// tool is, a client that did not sign, and reports what the platform answers (the request differs from the page's in `__token` / `_lid` and the X-TT-From-* headers as well: see
// product-shelf-common.mjs). Whether the platform accepts that is UNKNOWN: a refusal comes back as the platform's own words
// (FAILED with its code and msg), an unreadable answer is INDETERMINATE, and nothing is retried. Capture sheet in the handoff: what the page really sends for a launch.
// `--with-request-extra` (OFF by default; the same option and stance as fx-create's product-create) makes the token the way the page's own routine does (product-shelf-token.mjs: base64 of the shop
// id and a salt from the first product id, checked against the page's routine): one more read (the shop id, from the identity endpoint) and one more field in the launch, `request_extra[_aToken]`.
// The value encodes the shop id, so it is never printed: the preview shows a placeholder, and nothing of it is in a result. Whether to use it is the operator's / the main agent's decision; the
// help and the result say which way a run went (`requestExtra`, `evidence.notSent`).
//
// Answer. The page reads `data` as a LIST of per-product results { product_id, code, msg } (82625 `w` @2180), like every batch call of this family.
//
// The way back. The reverse write is `fxg product-offline` (a request with no client token), so `restorable: true`: the run's `restore` is an agreement for it
// (to "offline", from "on-sale"). MAX_PRODUCTS is this tool's own ceiling, not a platform rule.
//
// Not verified (needs the operator's launch captured and one authorized real run): the request on the wire (path, query, form body, content type, encoding, and whether
// `request_extra` is required), the answer's shape, the canOnline request and answer (and that the canOnline POST has no side effects), whether the list's host supplies its own confirm dialog
// (`renderShelveOrOffModal`) that adds fields to the request, that the list read-back sees the change at once, and the product_id_name_list filter the reader depends on.

import { IDENTITY_SOURCES } from '../../identity.mjs';
import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import {
    CHANNEL_TYPE, GOODS_COMMON, GOODS_QUERY, HOST_MODAL_UNKNOWN, MAX_PRODUCTS, NOT_SENT_HELP, OFFLINE, ON_SALE, PAGE_ONLY_PARTS, SHELF_OPTIONS, shelfHelpTail, goodsFormRequest, launchText,
    parseBatchProductAnswer, readShelfRow, runShelfCommand,
} from './product-shelf-common.mjs';
import { mismatch } from './product-shelf-form.mjs';
import { readProductRow } from './product-status.mjs';
import { LAUNCH_KEY, SignatureError, launchRequestExtra } from './product-shelf-token.mjs';

export const options = { ...SHELF_OPTIONS, 'with-request-extra': { type: 'boolean' } };

export const help = `dy fxg product-online — put offline products back on the shelf, 上架 (WRITE: a preview unless --execute)

  --product-id <a,b,…> the products (digits), at most ${MAX_PRODUCTS}
  --from offline       (optional) the approved CURRENT state: a product that no longer reads offline is not written (STATE_CONFLICT)
  --with-request-extra also send the page's request_extra field: an integrity value the page's own code computes from the shop id and the first product id (no secret, but it
                       encodes the shop id, so it is never printed: the preview shows a placeholder). OFF by default; costs one more read (the shop id). Whether the platform
                       requires it for a launch is NOT known.
${shelfHelpTail('For this command "to" is "on-sale" and "from" is empty or "offline".')}
Platform function: 商品管理 › 上架 / 批量上架, POST /product/tproduct/batchLaunchProduct with the page's own form body (product_ids[], channel_type 10, a fresh operation_id),
sent ONCE and never retried, after the platform's own launch check (POST /product/tproduct/canOnline, the page runs it before its confirmation): any limit_reason it returns
refuses the whole batch in the platform's words, and so does an answer it could not read or a check that could not be completed (nothing is sent). That check POST goes out on every real run before the
launch; it is counted as a request, not as a write (platformRequests, not platformWrites), it has never been seen on the wire and whether it has side effects is NOT known.
Only a product that reads offline with check_status 7 (可直接上架 — the page's dialog says it goes straight to 售卖中) is
launched; a product in any other state is blocked with the platform's numbers (the page's row button launches such a product too and its dialog calls that 提交审核; this command does not send it).
THE CLIENT TOKEN: the page's own request carries request_extra, a token its code computes; unless --with-request-extra is given this tool does not compute or imitate it, so this
request differs from the page's in that field. Whether the platform accepts the launch without it is NOT known — a refusal comes back as the platform's own words and is not retried.
With --with-request-extra the token is made the way the page's routine makes it (checked against that routine offline; never seen on the wire); the result says which way the run went.
Every product is read first (\`fxg product-status\`'s read) and read back afterwards: VERIFIED_SUCCESS only when the read-back shows on-sale (status 0, check_status 3).
The page transport is the way this write was designed for (the page adds its signature and anti-forgery header); over HTTP it is unverified, so --transport http is refused.
Restore: the run's \`restore\` is an agreement for \`fxg product-offline\` (to "offline", from "on-sale"). Outcomes: ACCEPTED_UNVERIFIED / OBSERVED_DESIRED_STATE /
INDETERMINATE mean read the product before acting; FAILED = the platform said no (its own words are kept); STATE_CONFLICT = the approved state no longer holds, or the
launch check refused or could not be completed (its answer could not be read: nothing was sent).
${NOT_SENT_HELP}Availability: registered and previewable; execution path verified offline against a fake platform; the request is built from the page's code (grade B), lacks the page's
request_extra unless --with-request-extra is given, and has not been seen on the wire; not executed on the platform. Not known either: whether the list's host supplies its own confirm dialog
(renderShelveOrOffModal) that adds fields to the request (the page's own dialog adds only sync_sub_product, for a shop with channel-product sync).
`;

/** The platform's launch check, exactly as the page sends it (JSON POST, the same operation id as the launch): what a run asks just before the write. */
export function canOnlineRequest(site, productIds, operationId) {
    return buildRequest({
        site, path: '/product/tproduct/canOnline', method: 'POST', query: GOODS_QUERY,
        body: { product_ids: productIds, channel_type: CHANNEL_TYPE, operation_id: operationId, ...GOODS_COMMON },
    });
}

const plainText = (v, max = 300) => (typeof v === 'string' ? v.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');

/**
 * What a canOnline answer says, read the way the page reads it (95010.8f8b32b6.js @3019: `data` → `data.limit_reason`): null when there is no limit, otherwise the
 * platform's words. A `data` that is neither missing nor an object, or a `limit_reason` that is neither missing nor an object, is SCHEMA_MISMATCH — a shape nobody
 * knows never reads as "no limit".
 */
export function launchLimit(json, what = '上架校验') {
    const data = json?.data;
    if (data === undefined || data === null) return null;
    if (typeof data !== 'object' || Array.isArray(data)) throw mismatch(what, '"data" is not an object (the page reads data.limit_reason from it)');
    const reason = data.limit_reason;
    if (reason === undefined || reason === null) return null;
    if (typeof reason !== 'object' || Array.isArray(reason)) throw mismatch(what, '"limit_reason" is not an object');
    const words = [plainText(reason.limit_title), plainText(reason.limit_text)].filter((w) => w !== '');
    return `${words.length ? words.join(' — ') : 'the platform reports a launch limit and gives no words'}${reason.can_continue === true ? ' (the page would let its operator click through; this tool cannot)' : ''}`;
}

/** The pre-send check of a run: the platform's own launch check for the products about to be launched. A refusal in words ends the batch as STATE_CONFLICT. */
async function checkLaunch({ t, site, accepted, operationId }) {
    const ids = accepted.map((p) => p.id);
    const what = `上架校验 canOnline (${ids.length} product(s))`;
    const limit = launchLimit(await readJson(t, site, canOnlineRequest(site, ids, operationId), { what }), what);
    return limit === null ? null : { reason: `the platform's own launch check (canOnline) refuses: ${limit}` };
}

/** The shop id of the session, from the identity endpoint (`IDENTITY_SOURCES.fxg`): a read, kept in memory, never printed. (A copy of fx-create's `readShopId`: this loop does not import another loop's file.) */
async function readShopId(t, site) {
    const src = IDENTITY_SOURCES.fxg;
    const json = await readJson(t, site, buildRequest({ site, path: src.path, query: src.query }), { what: 'the shop of this session' });
    const { ids } = src.read(json);
    if (typeof ids.shopId !== 'string') throw mismatch('the shop of this session', 'the answer carries no usable shop id (data.shopId)');
    return ids.shopId;
}

/** What is printed in place of the request_extra value: it encodes the shop id, so it is an identifier and never appears in a result. */
export const REQUEST_EXTRA_PLACEHOLDER = '<not printed: it encodes the shop id>';

/** The launch's fields: the batch fields and, with --with-request-extra, the page's `request_extra` between the operation id and the common data (the page's own order: `{product_ids, …extra, …h(ids)}`). */
function launchFields(productIds, operationId, requestExtra) {
    return {
        product_ids: productIds, channel_type: CHANNEL_TYPE, operation_id: operationId, ...(requestExtra === undefined ? {} : { request_extra: requestExtra }), ...GOODS_COMMON,
    };
}

/** The plan of the run: what to read, what it means, what to send, how to read it back. */
export const SPEC = Object.freeze({
    command: 'product-online',
    path: '/product/tproduct/batchLaunchProduct',
    idKind: 'product_id',
    to: ON_SALE,
    toMeaning: 'this command only puts offline products on the shelf',
    fromChoices: [OFFLINE],
    operationPrefix: 'batch_online',
    // --with-request-extra: read the shop id first (a read: a preview does it too, so that a token that cannot be made is seen before --execute)
    async prepare({ t, site, opts }) {
        if (opts['with-request-extra'] !== true) return undefined;
        const shopId = await readShopId(t, site);
        try {
            launchRequestExtra({ shopId, productIds: ['1'] });
        } catch (err) {
            if (err instanceof SignatureError) throw mismatch('the shop of this session', `the launch token cannot be made from it (${err.message})`);
            throw err;
        }
        return { shopId };
    },
    fields(productIds, operationId, _accepted, prepared) {
        return launchFields(productIds, operationId, prepared === undefined ? undefined : launchRequestExtra({ shopId: prepared.shopId, productIds }).extra);
    },
    describeFields(productIds, operationId, _accepted, prepared) {
        return launchFields(productIds, operationId, prepared === undefined ? undefined : { [LAUNCH_KEY]: REQUEST_EXTRA_PLACEHOLDER });
    },
    resultExtra: ({ prepared }) => (prepared === undefined
        ? { requestExtra: { sent: false, why: 'OFF by default: pass --with-request-extra to send the page\'s request_extra' } }
        : {
            requestExtra: { sent: true, key: LAUNCH_KEY, printed: false, madeBy: 'this tool, with the page\'s own routine (product-shelf-token.mjs), from the shop id and the first product id' },
            evidence: {
                grade: 'B',
                wire: 'the request has not been seen on the wire',
                built: 'from the page\'s own front-end code',
                notSent: PAGE_ONLY_PARTS,
                unknown: `whether the platform accepts this launch token (it is made as the page's routine makes it, checked offline, never seen on the wire; the shop id comes from the identity endpoint, not from the page's user info); ${HOST_MODAL_UNKNOWN}`,
            },
        }),
    restorable: true,
    parse: (data, ctx) => parseBatchProductAnswer(data, ctx),
    preSendCheck: checkLaunch,
    async read(t, site, id) {
        const found = await readShelfRow(t, site, id);
        if (found === null) return { absent: true, detail: 'the stock list holds no such product; nothing is sent for it' };
        const text = launchText(found.row);
        if (text === ON_SALE) return { current: text, noChange: true };
        if (text === OFFLINE) return { current: text };
        return {
            current: text,
            blocked: `${text}: only a product that reads offline with check_status 7 (可直接上架) is launched here; the page's row button launches any other offline product too and its dialog calls that 提交审核 (the platform then sends the product to review); this command does not send it`,
        };
    },
    async readBack(t, site, id) {
        const row = await readProductRow(t, site, id);
        return row === null ? null : launchText(row);
    },
    extra: {
        platformFunction: '商品管理 › 上架 / 批量上架 (POST /product/tproduct/batchLaunchProduct, after POST /product/tproduct/canOnline)',
        evidence: {
            grade: 'B',
            wire: 'the request has not been seen on the wire',
            built: 'from the page\'s own front-end code',
            notSent: `request_extra — the client-side token the page adds to this request; this tool does not compute or imitate it. And, as for every goods write of this tool: ${PAGE_ONLY_PARTS}`,
            unknown: `whether the platform accepts a launch without it; ${HOST_MODAL_UNKNOWN}`,
        },
        undo: 'restore is an agreement for fxg product-offline (to "offline", from "on-sale")',
        preCheck: 'a run first asks the platform\'s own launch check (POST /product/tproduct/canOnline, JSON, the same operation id) and refuses the whole batch on any limit_reason, on an answer it cannot read and when the check cannot be completed (STATE_CONFLICT, nothing sent); a preview sends no such POST. The check goes out on every real run, is a request and not a write in this tool\'s accounting (platformRequests, not platformWrites), has never been seen on the wire, and whether it has side effects is not known',
    },
});

export async function run(opts, ctx) {
    return runShelfCommand(SPEC, opts, ctx);
}

/** The fields and the request a run sends for these products (the preview shows the fields, the send encodes them): the default request, without request_extra; with a `requestExtra` object, the request --with-request-extra sends. */
export const onlineFields = (productIds, operationId, requestExtra) => launchFields(productIds, operationId, requestExtra);
export const onlineRequest = (site, productIds, operationId, requestExtra) => goodsFormRequest(site, SPEC.path, launchFields(productIds, operationId, requestExtra));
