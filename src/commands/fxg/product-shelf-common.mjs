// A helper of the 抖店 shelf / delete write commands (product-offline, product-online, product-delete, product-purge, product-recover),
// not a command: no options / help / run, so it is never registered. MODULE-MAP FX-03 (商品维护: 上下架、删除、回收站).
//
// What the five commands share, so that they differ only where the platform's own functions differ:
//   - the request family. They all call the 商品管理 page's own wrappers in the ffa-goods micro-frontend (read in the local script
//     store, 2026-09-29; every offset below is a raw character offset in the named file):
//       async/50815.64301eb7.js  batchOffline @4020, batchLaunchProduct @4610, batchDelete @4957, completeDelete @5779, batchRecover @4741,
//                                canOnline @6217 — each a `bE` call with `{dataType:"formData"}` (`(0,i.bE)("/product/tproduct/batchOffline",(0,o._)({product_ids:t},r),{dataType:"formData"})`), i.e. a POST whose body is the
//                                page's form string (product-shelf-form.mjs): `product_ids[]=<id>&…`. The wrapper `bE` (main.72e835e5.js @149758) is
//                                `tC(url, data, options, dataType = "json")`: a caller that passes no `{dataType:"formData"}` sends JSON (canOnline).
//       async/82625.e7e86b95.js  the batch hook the list's buttons call (T @3180 launch / offline, S @4976 delete, W @7438 purge, I @4238 recover): the
//                                extra fields are `Pw(operationId, …)` = `{channel_type:"10", operation_id}` (module 58156 @18048) and the operation id is
//                                `H5(name)` = `<name>_<Date.now()>_<12 hex>-<6 hex>-<12 hex>` (@17882; the hex pattern is `u()`, main.72e835e5.js module 94216 @213545, pattern string @213948),
//                                made ONCE per click. The batch buttons name it batch_online / batch_offline / batch_delete (goods-list-middle-bar.46b6623a.js
//                                @93610 / @93959 / @94306); the purge and recover calls carry no operation id and no channel type (`{product_ids}` only).
//                                The 上架 / 下架 confirmation (`F` @8784, `g=n.renderModal`; the branch at @11615) can also be handed to a modal the HOST supplies — `g&&!1!==g({operation:"batchShelve"|"batchOff",title,content,
//                                onClickOk:function(n){return T(t,i,a,J(n))}})` — where that function is the `renderShelveOrOffModal` of the list's context (goods-list-middle-bar @102667, 65890 @16753); the request's extras
//                                are then `J(n)` of whatever that modal passes to `onClickOk`. No script of the store provides it, so what the standard list does is NOT known (HOST_MODAL_UNKNOWN). The delete /
//                                recover / purge hooks have no such branch.
//     The signing SDK adds a_bogus / verifyFp / fp and the transport the anti-forgery header. The app's own request class adds `_lid` (a timestamp with a random tail) and `__token`
//     (its session token: fetched with GET /common/index/index and renewed, with the request replayed, when the platform answers its invalid-token code — main.72e835e5.js @305228; the order
//     app has the same code, main.e778811b.js @140848) to the query and to the body. `appid` and `_bid` are content and are sent, in the query and in the body (the request class puts
//     its common data in both: main.72e835e5.js @369183 addGlobalParams and @372914 instance.post). THIS TOOL SENDS NO `__token` AND NO `_lid`: the reads of both apps (`fxg products`,
//     `fxg stock`) are answered without them, and whether a WRITE is is NOT known — a refusal comes back as the platform's own words (FAILED), never as a success.
//     The goods app's request class also sets four request HEADERS on every request, through an axios request interceptor (main.72e835e5.js @149397-149560): `X-TT-From-Appid: ffa-goods`,
//     `X-TT-From-End: PC`, `X-TT-From-Page: <the page's origin + path>` and `X-TT-From-Version: <window.gfdatav1.ver>` (the header names of every captured goods-app request — the goods list,
//     getShopShipDelayRule — include all four; the captured order list and stock list requests, other apps, have none of them). THIS TOOL SENDS NONE OF THEM EITHER: the writes below set
//     Content-Type only. So a goods write of this tool differs from the page's own request in `__token` / `_lid`, in these four headers and, for the launch, in `request_extra` (product-shelf-online.mjs);
//     whether the platform looks at any of them is NOT known (`fxg products` and the other reads are answered without them). PAGE_ONLY_PARTS / NOT_SENT_HELP say it in every result and help.
//   - the per-product answer. The page reads `data` of batchOffline / batchLaunchProduct / batchDelete / batchRecover as a LIST of
//     `{ product_id, code, msg }` (82625.e7e86b95.js `w` @2180: `0===n.code` is a success, anything else a failure shown with `msg`; 50815 `y` @3864 throws
//     `{msg:r[0].msg}` when `0!==r[0].code`). Whether a batch answer names EVERY product is not known (the page never checks), so a product the answer does not
//     mention stays ACCEPTED_UNVERIFIED and the read-back decides. completeDelete's answer is never read by the page (it shows 「删除成功」 on a business code 0).
//   - the states. `status` of a product (420.692e619a.js @3219): 0 在线, 1 下线, 2 删除 (the 回收站), -2 彻底删除; `check_status` (@2325): 0 初始化, 1 未提交,
//     2 商品审核中, 3 审核通过, 4 商品审核驳回, 5 封禁, 6 商品解封, 7 可直接上架. The 库存管理 label (fxg product-status): 售卖中 = status 0 and check_status 3,
//     已下架 = status 1. The 10 rows of the captured stock list were all status 1 / check_status 7. A product in the 回收站 is listed by the goods list with
//     `tab=deleted, status=2, check_status="", is_online=""` (75102.7c02e520.js `ec` @9553-10283, where the search's product id is wrapped as `[id]`).
//   NOTHING of the write requests, of the recycle-bin listing or of the `product_id[]` filter has been seen on the wire (capture sheets in the handoff).
//
// The state texts every plan, read-back, restore and agreement of these commands use: "on-sale", "offline", "in-recycle-bin", "not-in-recycle-bin",
// "deleted" (nothing found any more); a state the page has no label for is a parenthesised note, which is never a value to write back.

import { randomBytes } from 'node:crypto';
import { usageError } from '../../errors.mjs';
import { readJson, rowsField, totalField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, mapLimit, parseIdList, readAgreement,
} from '../../write-command.mjs';
import { parseWriteResponse, runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { formPost, idText, mismatch } from './product-shelf-form.mjs';
import { readProductRow, shelfOf } from './product-status.mjs';

/**
 * The most products one run takes. This tool's own ceiling (every target is read before and again after the write): the page's batch buttons act on the rows
 * selected in the list, whose page size is 20 by default and 10 / 20 to choose from — 50 and 100 too for a shop with `support_list_product_100_size` (75102.7c02e520.js @25302);
 * no other limit was found in the page's code for these requests.
 */
export const MAX_PRODUCTS = 20;
export const CHANNEL_TYPE = '10';
/** The query the goods pages' request class puts on every request, and the same two keys it copies into the body. */
export const GOODS_QUERY = Object.freeze({ appid: '1', _bid: 'ffa_goods' });
export const GOODS_COMMON = Object.freeze({ appid: 1, _bid: 'ffa_goods' });

/**
 * What is not known about the list's own confirmation of a 上架 / 下架 (see the header of this file, 82625.e7e86b95.js `F` @8784, the branch @11615): the page can hand it to a `renderShelveOrOffModal` its host
 * supplies, and the extras of the request are then whatever that modal's onClickOk passes on. The provider is not in the script store. Said in the result's `evidence.unknown` of product-online and product-offline.
 */
export const HOST_MODAL_UNKNOWN = 'whether the list\'s host supplies its own confirm dialog (renderShelveOrOffModal: the batch hook hands the confirmation to it when it is set, and its onClickOk can add fields to this request); the provider is not in the script store';

/** What the page's own goods request has and this tool's does not (see the header of this file for where it was read): the machine-readable form, in `evidence.notSent` of every result. */
export const PAGE_ONLY_PARTS = '__token and _lid (query and body) and the X-TT-From-Appid / -End / -Page / -Version request headers: the goods app\'s request class adds them to every request of the page, this tool sends none of them; whether a write needs them is not known';
/** The same, as the paragraph every goods write command's help carries (before its availability line). */
export const NOT_SENT_HELP = 'Not sent, unlike the page\'s own request: the request class\'s __token and _lid (query and body) and its X-TT-From-Appid / -End / -Page / -Version headers; whether the platform requires any of them for a write is not known (a refusal comes back as its own words, FAILED, and is never retried).\n';

/** check_status names as the page's own enum spells them (420.692e619a.js @2325). Object.hasOwn is used to look one up. */
export const CHECK_STATUS_NAMES = Object.freeze({
    0: '初始化', 1: '未提交', 2: '商品审核中', 3: '审核通过', 4: '商品审核驳回', 5: '封禁', 6: '商品解封', 7: '可直接上架',
});
/** product status names (420.692e619a.js @3219). */
export const STATUS_NAMES = Object.freeze({ 0: '在线', 1: '下线', 2: '删除', '-2': '彻底删除' });

export const ON_SALE = 'on-sale';
export const OFFLINE = 'offline';
export const IN_BIN = 'in-recycle-bin';
export const NOT_IN_BIN = 'not-in-recycle-bin';
export const DELETED = 'deleted';

const nameOf = (table, n) => (Object.hasOwn(table, String(n)) ? ` ${table[String(n)]}` : '');
/** The page's name for a status number, or null: a number the page has no name for is never given one. Object.hasOwn keeps a prototype key from being read as a name. */
export const nameOrNull = (table, n) => (Object.hasOwn(table, String(n)) ? table[String(n)] : null);

/** "<name>_<ms>_<12 hex>-<6 hex>-<12 hex>": the page's operation id (H5 + u()). */
export function newOperationId(prefix, now = Date.now()) {
    const hex = randomBytes(15).toString('hex');
    return `${prefix}_${now}_${hex.slice(0, 12)}-${hex.slice(12, 18)}-${hex.slice(18, 30)}`;
}

/** `{product_ids, channel_type, operation_id, appid, _bid}`: the fields of the batch shelf / delete requests (the preview shows this, the send encodes it). */
export function batchFields(productIds, operationId) {
    return { product_ids: productIds, channel_type: CHANNEL_TYPE, operation_id: operationId, ...GOODS_COMMON };
}

/** `{product_ids, appid, _bid}`: the fields of the purge and recover requests (the page sends no operation id and no channel type with them). */
export function idsOnlyFields(productIds) {
    return { product_ids: productIds, ...GOODS_COMMON };
}

/** The POST of one goods write: the form body the page's encoder makes of `fields`. */
export function goodsFormRequest(site, path, fields) {
    return formPost({ site, path, query: GOODS_QUERY, fields });
}

/** The state text of a product row for the shelf: the page's label, or a parenthesised note (not a value) for a state the page calls 未知. */
export function shelfText(row) {
    return shelfOf(row) ?? `(unrecognised: status ${row.status}, check_status ${row.check_status})`;
}

/**
 * The state text of a product row for a LAUNCH. Only a product that reads status 1 with check_status 7 (可直接上架) is "offline" here: the page's own
 * dialog says launching that one goes straight to 售卖中, and calls launching any other offline product 提交审核 (65890.aec4cd17.js @6610). Everything else
 * that is not on sale is a note that carries the platform's own numbers and the page's names for them.
 */
export function launchText(row) {
    if (row.status === 0 && row.check_status === 3) return ON_SALE;
    if (row.status === 1 && row.check_status === 7) return OFFLINE;
    return `(status ${row.status}${nameOf(STATUS_NAMES, row.status)}, check_status ${row.check_status}${nameOf(CHECK_STATUS_NAMES, row.check_status)})`;
}

// ---------------------------------------------------------------------------------------------------------------------
// The answer of a batch write

/**
 * The batch answer as the base attributes it. The page reads `data` as a list of { product_id, code, msg } (code 0 = success); the base's inner `data` is {}
 * for a list, so the rows come from `envelope.data`. Anything that is not that shape is an anomaly (every target INDETERMINATE), never a success. With
 * `listOptional` (an endpoint whose answer the page never reads: completeDelete) an answer that is not a list at all is not an anomaly — nothing is known,
 * the read-back decides — but a list that is there must be well-formed.
 */
export function parseBatchProductAnswer(_data, { expectedIds, idKind, endpointName, contract, knownNotices, envelope }, { listOptional = false } = {}) {
    const rows = envelope?.data;
    const anomalies = [];
    const list = [];
    const errorDetails = [];
    if (!Array.isArray(rows)) {
        if (!listOptional) anomalies.push('the answer\'s data is not a list of per-product results (the page reads it as one)');
    } else {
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

// ---------------------------------------------------------------------------------------------------------------------
// The recycle bin (the goods list's 回收站 tab)

/**
 * The page's own list request for the 回收站 tab, asking for ONE product: GET /product/tproduct/list with the form defaults the captured on-sale request
 * shows (page, pageSize, draft_status 0, business_type 4, not_for_sale_search_type 1, order_field audit_time, sort desc) and what `ec` sets for the tab
 * (75102.7c02e520.js @10185-10283: `check_status=""`, `is_online=""`, `status=2`, `tab="deleted"`); the search's product id is wrapped as `[id]` (`l.product_id=[d]`) and
 * the page's GET encoder writes an array as `product_id[]=<id>`. The captured on-sale request (2026-09-28) is the base; the tab, the empty values and the
 * product filter are the page's code, NOT seen on the wire.
 */
export function recycleBinRequest(site, productId, { page = 0, pageSize = 10 } = {}) {
    return buildRequest({
        site, path: '/product/tproduct/list',
        query: {
            page: String(page), pageSize: String(pageSize), draft_status: '0', tab: 'deleted', business_type: '4', is_online: '', not_for_sale_search_type: '1',
            check_status: '', status: '2', order_field: 'audit_time', sort: 'desc', ...(productId === null ? {} : { 'product_id[]': productId }), ...GOODS_QUERY,
        },
    });
}

/** The state text of a row of the 回收站 list: "in-recycle-bin" for the status the page's enum calls 删除 (2), else a note that carries the number. */
export function binText(row) {
    return row.status === 2 ? IN_BIN : `(recycle-bin list row with status ${row.status}${nameOf(STATUS_NAMES, row.status)})`;
}

/**
 * The row of one 回收站 lookup answer: null when the list is empty with total 0, the single row of the product asked for otherwise. A row that is not the product's, more
 * than one row, a total that disagrees with the rows, or a row without the fields every captured row of this endpoint has (product_id as text, status and
 * check_status as whole numbers, operations as a list when it is there) is SCHEMA_MISMATCH — a filter that was not honoured must not read as "the recycle bin is empty".
 */
export function lookupBinRow(json, productId, what = '回收站查询') {
    const list = rowsField(json, 'data', what, { id: 'product_id' });
    const total = totalField(json, 'total', what);
    if (total < list.length) throw mismatch(what, `the answer lists ${list.length} product(s) but reports a total of only ${total}`);
    if (list.length === 0) {
        if (total !== 0) throw mismatch(what, `the list is empty but the answer reports a total of ${total}`);
        return null;
    }
    const mine = list.filter((row) => idText(row.product_id) === productId);
    if (mine.length === 0) throw mismatch(what, `the answer lists ${list.length} product(s) (total ${total}) but not the one asked for; the product_id filter may not have been honoured`);
    if (mine.length > 1) throw mismatch(what, 'the answer lists the product more than once');
    return checkBinRow(mine[0], what);
}

/**
 * The fields of a goods-list row that every read of the 回收站 needs: product_id as text (an id above 2^53 is only exact as text), status and check_status as whole numbers,
 * operations as a list when it is there. Every captured row of this endpoint (18 of 18 on the on-sale tab) has them; anything else is SCHEMA_MISMATCH.
 */
export function checkBinRow(row, what) {
    if (typeof row.product_id !== 'string') throw mismatch(what, 'product_id is not a string (an id above 2^53 is only exact as text)');
    if (!Number.isInteger(row.status)) throw mismatch(what, '"status" is missing or not a whole number (every captured row of this list has it as an integer)');
    if (!Number.isInteger(row.check_status)) throw mismatch(what, '"check_status" is missing or not a whole number (every captured row of this list has it as an integer)');
    if (row.operations !== undefined && !Array.isArray(row.operations)) throw mismatch(what, '"operations" is not a list (every captured row of this list has it as a list)');
    return row;
}

/** One product's 回收站 row (or null) through `t`. A read: a platform refusal, a wall or a login answer is thrown. */
export async function readBinRow(t, site, productId) {
    const what = `回收站 ${productId}`;
    return lookupBinRow(await readJson(t, site, recycleBinRequest(site, productId), { what }), productId, what);
}

/**
 * What the platform says about one operation on a list row: the row's own `operations` list (captured rows: [{ name, key, status: "enable" | "disable", reason, … }]),
 * read the way the page reads it (14191.da444526.js @8128: the keys; 65890.aec4cd17.js: a row shows an operation unless its status is "hidden", and greys it out
 * unless it is enabled). null when the row has no such list or no such operation; `operationRefusal` tells the two apart.
 */
export function operationOf(row, key) {
    if (!Array.isArray(row.operations)) return null;
    const op = row.operations.find((o) => o !== null && typeof o === 'object' && o.key === key);
    if (!op) return null;
    return { status: typeof op.status === 'string' ? op.status : null, reason: typeof op.reason === 'string' ? op.reason : '' };
}

/** The keys a row's operation list does have, for a refusal to name: once each, in the list's order, at most ten of at most 30 characters (they are the platform's words, not ours). */
function listedKeys(operations) {
    const keys = [...new Set(operations.filter((o) => o !== null && typeof o === 'object' && typeof o.key === 'string' && o.key !== '').map((o) => o.key.slice(0, 30)))];
    if (operations.length === 0) return 'the list is empty';
    if (keys.length === 0) return 'the list has no operation with a key';
    return `it lists: ${keys.slice(0, 10).join(', ')}${keys.length > 10 ? ', …' : ''}`;
}

/**
 * Why the platform's own operation list refuses `key` for a row, or undefined when it does not. The page draws a row's actions from this list and from nothing else
 * (65890.aec4cd17.js: one action for each entry of `operations`, none for a key that is not in it; the captured on-sale rows omit `online`, `recover` and `complete_delete`:
 * what a row does not offer is not listed). So an entry that is not enabled refuses, and so does a list that is there and has no entry for the key — the platform's own
 * word that the row does not offer the operation, the same rule as the order row's `action_map`. Only a row that carries no list at all says nothing, and that is not a refusal.
 */
export function operationRefusal(row, key) {
    if (!Array.isArray(row.operations)) return undefined;
    const op = operationOf(row, key);
    if (op === null) return `the platform's own operation list for this product does not offer "${key}" (${listedKeys(row.operations)})`;
    if (op.status === 'enable') return undefined;
    return `the platform's own operation list marks "${key}" as ${op.status === null ? 'not enabled' : op.status} for this product${op.reason.trim() !== '' ? ` (${op.reason.trim().slice(0, 160)})` : ''}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// The shared command flow

/** One product's stock-list row as { row, shelf, text }, or null when the list holds no such product. A read: a platform refusal, a wall or a login answer is thrown. */
export async function readShelfRow(t, site, id) {
    const row = await readProductRow(t, site, id);
    return row === null ? null : { row, shelf: shelfOf(row), text: shelfText(row) };
}

/** Why a product in a state the page has no label for is not handled by the shelf / delete commands. */
export const unlabelledBlock = (row) => `the page labels this state 未知 (status ${row.status}, check_status ${row.check_status}); only a product it labels 售卖中 or 已下架 is handled here`;

/** The read-back of a product's shelf state: the shelf text, or null when the stock list holds it no more. */
export async function readShelfBack(t, site, id) {
    const row = await readProductRow(t, site, id);
    return row === null ? null : shelfText(row);
}

/** The read-back of a product's place: the recycle bin first, then the stock list; null when neither holds it. */
export async function readPlaceBack(t, site, id) {
    const bin = await readBinRow(t, site, id);
    if (bin !== null) return binText(bin);
    return readShelfBack(t, site, id);
}

/**
 * What to do to which products, from the options or the agreement, before anything is opened. `spec.to` is the only requested state and
 * `spec.fromChoices` the approved current states a caller may name.
 */
export function readTargets(spec, opts) {
    const choices = spec.fromChoices.map((c) => `"${c}"`).join(' or ');
    const max = spec.maxTargets ?? MAX_PRODUCTS;
    if (opts.agreement !== undefined) {
        const flagged = ['product-id', 'from'].filter((k) => opts[k] !== undefined);
        if (flagged.length) throw usageError(`give --agreement or --product-id/--from, not both (also given: ${flagged.map((k) => `--${k}`).join(', ')})`);
        return readAgreement(opts.agreement, { max }).map((t) => {
            if (t.to !== spec.to) throw usageError(`agreement target ${t.id}: "to" must be "${spec.to}" (${spec.toMeaning})`);
            if (t.from !== null && !spec.fromChoices.includes(t.from)) throw usageError(`agreement target ${t.id}: "from" must be empty or ${choices}`);
            return { id: t.id, approved: t.from };
        });
    }
    const ids = parseIdList(opts['product-id'], { name: 'product-id', max });
    if (opts.from !== undefined && !spec.fromChoices.includes(opts.from)) throw usageError(`--from must be ${choices} (got "${String(opts.from).slice(0, 30)}")`);
    return ids.map((id) => ({ id, approved: opts.from ?? null }));
}

/** The options every command of the family takes. */
export const SHELF_OPTIONS = {
    'product-id': { type: 'string' }, from: { type: 'string' },
    ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

/**
 * The lines of a help text every command of the family ends with: the agreement, the write flag, the page-only options. `forThis` says what "to" and "from" are for the command,
 * and goes right after the agreement's own description.
 */
export const shelfHelpTail = (forThis) => `${AGREEMENT_HELP}                       ${forThis}
${WRITE_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file
`;

/**
 * One run of a shelf / delete command. `spec`:
 *   command, path, idKind ('product_id'), to (the only requested state), toMeaning, fromChoices, operationPrefix (or null), fields(ids, operationId, accepted),
 *   read(t, site, id) → { absent: true, detail } | { current, noChange?, blocked?, data? }, readBack(t, site, id) → state text or null,
 *   parse(data, ctx) (default: the base's own), restorable, preSendCheck?({ t, site, accepted, operationId }), extra (fields merged into the result),
 *   previewNote? (a caveat shown as the detail of every preview row that would be sent — not of one that is blocked, not found or needs no change: those keep their own words),
 *   noteSuffix? (a sentence added to the result's `note`, which the base composes),
 *   maxTargets? (the most products one run takes: MAX_PRODUCTS when not given; a request the page makes for ONE product at a time says 1),
 *   `data` of a read is kept on the target's plan, and `fields` is given the accepted plans (each `.id` and `.data`) as its third argument — for a request that carries something
 *   the read found (the cancel's publish id); resultExtra?({ targets, reads, prepared, opts }) → fields merged into the result after `extra` (what the reads found that the result should
 *   show); prepare?({ t, site, opts, targets }) → what the command needs before it reads its targets (an async read of its own: the launch's shop id), handed to `fields` as its fourth
 *   argument; describeFields?(…same arguments as fields) → the fields the PREVIEW shows, when they must differ from what is sent (a value that must never be printed).
 */
export async function runShelfCommand(spec, opts, ctx) {
    const site = SITES.fxg;
    const targets = readTargets(spec, opts); // every usage error is raised here, before the transport exists
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const prepared = spec.prepare === undefined ? undefined : await spec.prepare({ t, site, opts, targets });
        const reads = await mapLimit(targets, (target) => spec.read(t, site, target.id));
        const operationId = spec.operationPrefix === null ? null : newOperationId(spec.operationPrefix, (ctx.now ?? Date.now)());
        const plans = targets.map((target, i) => {
            const r = reads[i];
            if (r.absent) return { id: target.id, current: '(not found)', desired: spec.to, located: false, previewDetail: r.detail };
            return {
                id: target.id, current: r.current, desired: spec.to, noChange: r.noChange === true,
                ...(r.data !== undefined ? { data: r.data } : {}),
                ...(r.blocked !== undefined ? { blocked: r.blocked } : {}),
                ...(spec.previewNote !== undefined && r.blocked === undefined && r.noChange !== true ? { previewDetail: spec.previewNote } : {}),
                approvedCurrent: target.approved === null ? undefined : target.approved,
                conflictCheck: async () => {
                    const again = await spec.read(t, site, target.id);
                    return again.absent ? null : again.current;
                },
            };
        });
        const idsOf = (accepted) => accepted.map((p) => p.id);
        const run = await runWritePlan({
            execute: opts.execute, plans, idKind: spec.idKind, endpointName: spec.path, attempts: () => writeAttempts(t), maxTargets: spec.maxTargets ?? MAX_PRODUCTS, restorable: spec.restorable,
            ...(spec.parse !== undefined ? { parse: spec.parse } : {}),
            describeRequest: (accepted) => ({ method: 'POST', path: spec.path, query: GOODS_QUERY, body: (spec.describeFields ?? spec.fields)(idsOf(accepted), operationId, accepted, prepared) }),
            send: (accepted) => sendWrite(t, site, goodsFormRequest(site, spec.path, spec.fields(idsOf(accepted), operationId, accepted, prepared))),
            ...(spec.preSendCheck ? { preSendCheck: (accepted) => spec.preSendCheck({ t, site, accepted, operationId }) } : {}),
            verify: async (asked) => new Map(await mapLimit(asked, async (p) => [p.id, await spec.readBack(t, site, p.id)])),
        });
        const finished = finishWrite({
            site, command: spec.command, execute: opts.execute, run, ctx,
            extra: {
                requestContentType: 'application/x-www-form-urlencoded (the page\'s own form encoding; the preview shows the fields)', ...spec.extra,
                ...(spec.resultExtra !== undefined ? spec.resultExtra({ targets, reads, prepared, opts }) : {}),
            },
        });
        if (spec.noteSuffix !== undefined) finished.result.note = `${finished.result.note} ${spec.noteSuffix}`;
        return finished;
    } finally {
        t.close();
    }
}
