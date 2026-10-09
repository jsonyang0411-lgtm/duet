// `fxg stock-set`: set (or raise) the stock of specific SKUs — the 商品管理 page's 「批量改库存」. MODULE-MAP FX-05 (库存修改).
//
// AVAILABILITY. (1) registered and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers
// only in the shapes the page's code reads; (3) real execution is NOT authorized by anything here; (4) never executed on the real platform.
//
// EVIDENCE GRADE B. The request is the one the 商品管理 page's own code builds; nothing of it has been captured on the wire (the handoff's evidence
// requests R1, R3 and R5). Read in the local script store (ffa-goods, 2026-09-29; every offset is a raw character offset into the file):
//   - the request (async/57569.ec2b9d8d.js raw 13882): `er=function(e,n,t){var i={req_token:e,stock_incremental:n,update_stock_items:(0,et.Jh)(t,n)};
//     return(0,y.bE)("/product/tproduct/batchUpdateStock",i)}` — POST, JSON: `bE` is `tC` (module 27881, raw 117727: `bE:function(){return tC}`), whose default `dataType` is "json"
//     (main.72e835e5.js raw 149758, `tg.post(e,t,{dataType:u,…n})` at raw 150284), so the body is an object, not a form. Common fields appid and _bid go on the URL and into the
//     body (the request class: `instance.post` raw 372914 adds them to the query, `this.post` raw 371769 to the body; __token, _lid and the signature
//     are the page's own / the page SDK's and are not sent here).
//   - one entry per SKU (57569 raw 18211, `eD`): { spec_detail_ids: [value_spec_detail_id.toString() …], stock_num: <the SKU's stock now>, sku_type: 0,
//     stock_num_map: {}, sku_id: <the row's id, as it is>, sku_name: <value_name joined with "/">, stock_inc_info: { stock_base_num, stock_inc_num,
//     operate_type: 1 }, exclude_stock: false }; on submit (raw 15554, `eF`) only SKUs whose stock_inc_num is not null are kept, per product.
//   - `Jh` (async/86159.0d6fabdd.js raw 6154-6415, module 95407) turns them into the request's items: with stock_incremental true the entry's
//     stock_inc_info becomes { stock_inc_num: Number(x || 0) } and stock_num stays the SKU's current stock; with it false (the page's 「增量修改库存模式」
//     switched off, 「设置为统一库存」) stock_num becomes Number(x || 0) — the NEW stock — and stock_inc_info is deleted; entries of one product are merged into
//     one { product_id, stock_item_info: [...] }. The request has NO update_scene in this modal (the two reach-optimize cards add one).
//   - the page's own rules: the number input is `precision: 0, min: 0, max: 1e7` — the row's input (raw 4232) and the product's all-SKUs input (raw 7782) both have a validator that leaves a 0 alone
//     (`n&&!isNumber(n)&&setValue(null,"清除非法数值")`), so 0 is a stock they take (`--to 0`); the 「设置为统一库存」 box on top (raw 21531) has the same limits but its own validator
//     `null===n||n>0||setValue(null,"清除非法数值")` (raw 21409) CLEARS a 0 — that box does not take one, and 0 is not shown by it. 「修改后库存不能小于0」 (raw 4081, 7453). At most 20 PRODUCTS per
//     submit: the 「批量改库存」 button (goods-list-middle-bar.46b6623a.js, `id:"batch_edit_stock"` at raw 38656) refuses more with 「一次最多修改20个商品」 (`(null==i?void 0:i.length)>20`, raw 38773, on
//     the selected product ids); the 「确认补充库存」 button of the restock wrapper in 57569.ec2b9d8d.js (raw 24809, `disabled:!(f&&f>0&&f<=20)`, 「单次批量补充库存的商品数不超过 20 个」) says 20 too, but that
//     is the other feature's limit (the same number).
//   - the answer (raw 16484): `data` is a LIST of { product_id, code, msg }, one per product; `0 === code` is a success, anything else a failure with msg. The page does nothing at
//     all with an empty (or missing) list (`if(i.data?.length){…}`: no success message, no failure one), so a product the list does not mention is NOT acknowledged: the run
//     passes the contract { successList: 'required' } and an answer that leaves a target out is INDETERMINATE until the read-back has looked (never VERIFIED_SUCCESS by the read-back alone).
//   - 「减」 (reduce) is NOT offered here: the page's 增/减 enum defines its members as "增" = 1 and "减" = -1 but the code reads `Z.K` (raw 3528, 4823, 7018,
//     8415, 22177), which is undefined when that enum is run — so no negative increment is derived from the page's code. Lower a stock with --to.
// HIDDEN INPUT: `req_token`. `eo("list")` (raw 13382) is called when the modal's button is clicked (`er(eo("list"),ed,n)`, raw 16362) and takes it from `window.logids`,
// which the request class fills with "<ts>-<x-tt-logid>-<path>-<status>" for every answer that carries an x-tt-logid response header — only those: `if(u){…unshift…}`, newest
// first (main.72e835e5.js raw 369330-369563): it is the x-tt-logid of the LATEST /product/tproduct/list answer at the time of the send. This command takes the x-tt-logid of the
// newest list answer it has read when it sends — the pre-read, or the conflict re-read a guarded (--from / agreement "from") target makes right before the send, whichever is
// later; an answer without the header is not counted, as in the page — cut the way the page cuts it (the page keeps "<ts>-<logid>-<path>-<status>" and reads the second piece of
// a split on "-": a logid holding a "-" is cut at it; see reqTokenOf). The transports' results carry header NAMES only today; the value has to come from a `logId` field (shared
// change request S1). Without it a real run sends NOTHING (every target is FAILED, notSent) and a preview shows req_token as null. A wrong guess about what the platform does
// with the token is a platform refusal, not a write.
//
// Semantics of the value. stock_num is the SKU's stock as the 商品管理 list shows it (`fxg sku-list`); how it relates to 库存管理's total / spot / future numbers
// (fxg stock) is NOT established (in the captured 库存管理 rows spot and future are 0 and total = unoccupied). The SKU's stock is read before and after.
//
// Two modes, both the page's own: --to N sends stock_incremental false and stock_num N (the platform sets the SKU to N, whatever orders came in since the
// read); --add N sends stock_incremental true and stock_inc_num N (the platform adds N to ITS current stock: a concurrent order is kept, so the read-back may
// then differ from current + N and says so). The restore of either is a --to (an agreement) with the old value, guarded by the value just written.
//
// Not verified: everything on the wire (path, query, body, content type, encoding, that the platform accepts a request without __token / the page's X-TT-From-*
// headers, the answer's shape, that the scene's list read-back sees the change at once, that req_token is what the platform wants).

import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { buildRequest } from '../../request.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList, readAgreement,
} from '../../write-command.mjs';
import { WriteSendError, parseWriteResponse, runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { MAX_PRODUCTS, readSkuRows, reqTokenOf } from './sku-list.mjs';

/** This tool's own ceiling on SKU targets per run (the page has none: it caps PRODUCTS at 20). */
export const MAX_SKUS = 100;
/** The page's number input: `max: 1e7`. */
export const MAX_STOCK = 10_000_000;
const MAX_FROM = 9_999_999_999;
const PATH = '/product/tproduct/batchUpdateStock';
const QUERY = { appid: '1', _bid: 'ffa_goods' };

const NO_LOGID = 'the platform\'s req_token is the x-tt-logid response header of the list answer this request is built from, and there is none to use (this transport\'s result carries no header '
    + 'values — no logId — or the value has nothing before its first "-"): the request cannot be built the way the page builds it, so it was not sent';

export const options = {
    'product-id': { type: 'string' }, 'sku-id': { type: 'string' }, to: { type: 'string' }, add: { type: 'string' }, from: { type: 'string' },
    ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg stock-set — set or raise the stock of specific SKUs, the 商品管理 page's 「批量改库存」 (WRITE: a preview unless --execute)

  --product-id <a,b,…> the products the SKUs belong to (digits), at most ${MAX_PRODUCTS} (the page's own batch limit); required, also with --agreement
  --sku-id <a,b,…>     the SKUs to change (digits), at most ${MAX_SKUS} (this tool's own ceiling): \`fxg sku-list\` shows them; each must be a SKU of one of the products
  --to <n>             set every listed SKU's stock to n (a whole number, 0 to ${MAX_STOCK}): the page's 「设置为统一库存」 — stock_incremental false
  --add <n>            raise every listed SKU's stock by n (a whole number, 1 to ${MAX_STOCK}): the page's incremental mode — the platform adds n to ITS stock.
                       A reduction is not offered (see below): lower a stock with --to
  --from <n>           (optional, ONE SKU only) the approved CURRENT stock: a SKU that no longer reads n is not written (STATE_CONFLICT)
${AGREEMENT_HELP}                       Every target is set (--to style): "to" is the new stock (0 to ${MAX_STOCK}), "from" (optional) the approved current stock; "id" is the SKU id.
${WRITE_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

What it drives: the 商品管理 page's 「批量改库存」 modal — POST /product/tproduct/batchUpdateStock (JSON; req_token, stock_incremental, update_stock_items),
after the modal's own list read (fxg sku-list). It is sent ONCE and never retried; the page transport is the way it was designed for (the page adds its
signature and anti-forgery header), so --transport http is refused. The SKUs are read first and read back afterwards from the same list; a SKU that
already has the requested stock is NO_CHANGE_NEEDED; a SKU the products do not hold, or whose stock would go below 0, is never sent. The platform
answers per PRODUCT: a product it names as failed fails all its listed SKUs.
Restore: every written SKU keeps what it read before — the result's restoreAgreement is ready to write to a file as JSON ({ "targets": [{ "id", "to", "from" }] }: a --to for the
old value, guarded by the value just written) and to run with --product-id and --agreement --execute. It is a real write too. A SKU whose stock read below 0 cannot be set back
(the page's input takes 0 and up): it is left out of the agreement and named in restoreSkipped.
Outcomes: VERIFIED_SUCCESS only when the read-back shows the requested stock; ACCEPTED_UNVERIFIED / OBSERVED_DESIRED_STATE / INDETERMINATE mean read it
before acting; FAILED = the platform said no (its words are kept) or nothing was sent; STATE_CONFLICT = the approved stock no longer holds.
Availability, stated plainly: registered and previewable; the execution path is verified against a fake platform only; evidence grade B (the request is
built from the page's code, nothing was captured on the wire); never executed for real. A real run also needs the transport to hand over the x-tt-logid
of the list answer (the page's req_token): without it every target is FAILED with notSent and the preview shows req_token null.
Not offered: 「减」 — the page's reduce option reads an enum member its own code does not define, so a negative increment is not derived from the page.
In the printed request the run's output rules hide digit runs of six or more inside text (the spec-detail ids) unless they are a target's id; numbers such as
the stock stay readable.
`;

// -------------------------------------------------------------------------------------------------------------------------
// The request

/**
 * The request's update_stock_items for `entries` ([{ sku, value }] in target order; `sku` from parseSkuRows, `product` its product id), built the
 * way the page's eD + Jh build them (see the header). `incremental`: value is an increment (stock_inc_info) and stock_num stays the current stock;
 * otherwise value is the NEW stock (stock_num) and there is no stock_inc_info. Entries of one product are merged, in the order of first appearance.
 */
export function updateStockItems(entries, incremental) {
    const byProduct = new Map();
    for (const { product, sku, value } of entries) {
        const item = {
            spec_detail_ids: sku.specDetailIds,
            stock_num: incremental ? sku.stockNum : value,
            sku_type: 0,
            stock_num_map: {},
            sku_id: sku.skuIdRaw,
            sku_name: sku.name,
            ...(incremental ? { stock_inc_info: { stock_inc_num: value } } : {}),
            exclude_stock: false,
        };
        if (!byProduct.has(product)) byProduct.set(product, { product_id: product, stock_item_info: [] });
        byProduct.get(product).stock_item_info.push(item);
    }
    return [...byProduct.values()];
}

/** The request body: the page's three fields, then the common fields the request class adds (appid, _bid). `reqToken` may be null (a preview without it). */
export function batchUpdateStockBody({ reqToken, incremental, entries }) {
    return { req_token: reqToken, stock_incremental: incremental, update_stock_items: updateStockItems(entries, incremental), appid: 1, _bid: 'ffa_goods' };
}

export function batchUpdateStockRequest(site, { reqToken, incremental, entries }) {
    return buildRequest({ site, path: PATH, method: 'POST', query: QUERY, body: batchUpdateStockBody({ reqToken, incremental, entries }) });
}

/**
 * The batch answer as the base attributes it. The page reads `data` as a list of { product_id, code, msg } (code 0 = success); the base's inner
 * `data` is {} for a list, so the rows come from `envelope.data`. Anything that is not that shape is an anomaly (every target INDETERMINATE), never a
 * success. The answer names PRODUCTS: `expectedIds` are the product ids of the accepted targets (a product twice when two of its SKUs are targets).
 */
export function parseStockAnswer(_data, { expectedIds, endpointName, contract, knownNotices, envelope }) {
    const rows = envelope?.data;
    const anomalies = [];
    const list = [];
    const errorDetails = [];
    if (!Array.isArray(rows)) {
        anomalies.push('the answer\'s data is not a list of per-product results (the page reads it as one)');
    } else {
        rows.forEach((row, i) => {
            if (row === null || typeof row !== 'object' || Array.isArray(row)) anomalies.push(`result row ${i} is not an object`);
            else if (!Number.isInteger(row.code)) anomalies.push(`result row ${i} has no numeric code`);
            else if (row.code === 0) list.push({ product_id: row.product_id });
            else errorDetails.push({ product_id: row.product_id, msg: row.msg });
        });
    }
    const parsed = parseWriteResponse({ list, errorCount: errorDetails.length, errorDetails },
        { expectedIds: [...new Set(expectedIds)], idKind: 'product_id', endpointName, contract, knownNotices });
    parsed.anomalies.push(...anomalies);
    parsed.trustworthy = parsed.anomalies.length === 0 && !parsed.hasUnattributedError;
    return parsed;
}

// -------------------------------------------------------------------------------------------------------------------------
// The targets

const WHOLE = /^(0|[1-9]\d{0,9})$/;

/** A stock the page's input accepts (a whole number, 0 to `max`) from an option or an agreement (text or number); a usage error otherwise. */
function stockNumber(v, label, max = MAX_STOCK) {
    let n = Number.NaN;
    if (typeof v === 'number') n = Number.isSafeInteger(v) ? v : Number.NaN;
    else if (typeof v === 'string' && WHOLE.test(v)) n = Number(v);
    if (!Number.isSafeInteger(n) || n < 0 || n > max) {
        throw usageError(`${label} must be a whole number from 0 to ${max} (got ${JSON.stringify(String(v)).slice(0, 44)})`);
    }
    return n;
}

/** The targets and the options' meaning, every usage error raised here (before any transport exists). `mode` is 'set' or 'add', for the whole run. */
export function readTargets(opts) {
    const productIds = parseIdList(opts['product-id'], { name: 'product-id', max: MAX_PRODUCTS });
    if (opts.agreement !== undefined) {
        const flagged = ['sku-id', 'to', 'add', 'from'].filter((k) => opts[k] !== undefined);
        if (flagged.length) throw usageError(`give --agreement or --sku-id/--to/--add/--from, not both (also given: ${flagged.map((k) => `--${k}`).join(', ')})`);
        const targets = readAgreement(opts.agreement, { max: MAX_SKUS }).map((t) => ({
            id: t.id, value: stockNumber(t.to, `agreement target ${t.id}: "to"`), from: t.from === null ? null : stockNumber(t.from, `agreement target ${t.id}: "from"`, MAX_FROM),
        }));
        return { productIds, mode: 'set', targets };
    }
    const skuIds = parseIdList(opts['sku-id'], { name: 'sku-id', max: MAX_SKUS });
    if ((opts.to === undefined) === (opts.add === undefined)) throw usageError('give exactly one of --to <n> (set the stock to n) or --add <n> (raise it by n)');
    let mode = 'set';
    let value;
    if (opts.to !== undefined) {
        value = stockNumber(opts.to, '--to');
    } else {
        mode = 'add';
        if (typeof opts.add === 'string' && /^-/.test(opts.add.trim())) {
            throw usageError('--add takes a positive number: a reduction is not offered (the page\'s own reduce option reads an enum member its code does not define); lower a stock with --to <n>');
        }
        value = stockNumber(opts.add, '--add');
        if (value === 0) throw usageError('--add must be at least 1 (a whole number from 1 to ' + MAX_STOCK + ')');
    }
    if (opts.from !== undefined && skuIds.length !== 1) throw usageError('--from guards ONE SKU; for several SKUs each with its own approved stock, use --agreement');
    const from = opts.from === undefined ? null : stockNumber(opts.from, '--from', MAX_FROM);
    return { productIds, mode, targets: skuIds.map((id) => ({ id, value, from })) };
}

// -------------------------------------------------------------------------------------------------------------------------
// The command

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const { productIds, mode, targets } = readTargets(opts); // every usage error is raised here, before the transport exists
    const incremental = mode === 'add';
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        // ONE read of the modal's list for every product: the SKU rows the request is built from, and the x-tt-logid it is tied to.
        const first = await readSkuRows(t, site, productIds, { what: 'SKU list (before the write)' });
        // The page's req_token is the x-tt-logid of the NEWEST list answer when the button is clicked, and only an answer that carries the header counts: track it across every list
        // read made before the send (the pre-read, then a conflict re-read). null when the transport did not hand the header over.
        let latestLogId = first.logId;
        const reqTokenNow = () => reqTokenOf(latestLogId);
        const ownerOf = new Map(); // SKU id -> product id, for the targets that were found
        const skuOf = new Map();
        const targetOf = new Map(targets.map((x) => [x.id, x]));
        const shown = (x) => (incremental ? `+${x.value}` : String(x.value));
        // The conflict re-read, once per product (the base asks for it target by target, right before the send).
        const memo = new Map();
        const freshProduct = (productId) => {
            if (!memo.has(productId)) {
                memo.set(productId, readSkuRows(t, site, [productId], { what: `SKU list of product ${productId} (immediately before the write)` }).then((read) => {
                    if (read.logId !== null) latestLogId = read.logId;
                    return read;
                }));
            }
            return memo.get(productId);
        };
        const plans = targets.map((target) => {
            const productId = first.skuOwner.get(target.id);
            if (productId === undefined) {
                return {
                    id: target.id, current: '(not found)', desired: shown(target), located: false,
                    previewDetail: 'no SKU with this id among the SKUs of the listed products (the modal\'s list may also hide a product the page cannot batch-edit); nothing is sent for it',
                };
            }
            const sku = first.products.get(productId).skus.find((s) => s.skuId === target.id);
            ownerOf.set(target.id, productId);
            skuOf.set(target.id, sku);
            const want = incremental ? sku.stockNum + target.value : target.value;
            const blocked = [];
            if (sku.specUnsafe) blocked.push('a spec-detail id of this SKU is a number above 2^53 in the platform\'s answer, so the request cannot carry it exactly');
            if (want < 0) blocked.push(`the stock after the change would be ${want}: the page refuses a stock below 0 (「修改后库存不能小于0」)`);
            return {
                id: target.id, current: String(sku.stockNum), desired: String(want), noChange: want === sku.stockNum,
                ...(blocked.length ? { blocked } : {}),
                approvedCurrent: target.from === null ? undefined : String(target.from),
                conflictCheck: async () => {
                    const again = (await freshProduct(productId)).products.get(productId);
                    const now = again?.skus.find((s) => s.skuId === target.id);
                    return now === undefined ? null : now.stockNum;
                },
            };
        });
        const entriesOf = (accepted) => accepted.map((p) => ({ product: ownerOf.get(p.id), sku: skuOf.get(p.id), value: targetOf.get(p.id).value }));
        const bodyFor = (accepted) => batchUpdateStockBody({ reqToken: reqTokenNow(), incremental, entries: entriesOf(accepted) });
        if (!opts.execute && reqTokenNow() === null) {
            ctx.note?.('note: this transport did not hand over the x-tt-logid of the list answer (the page\'s req_token), so a real run of this write would send nothing '
                + '(every target FAILED, notSent); the preview shows req_token null.');
        }
        const run = await runWritePlan({
            execute: opts.execute, plans, idKind: 'sku_id', endpointName: PATH, attempts: () => writeAttempts(t), maxTargets: MAX_SKUS, restorable: true,
            platformIdOf: (skuId) => ownerOf.get(skuId) ?? skuId, parse: parseStockAnswer,
            // The page reads one { product_id, code } row per product: a product the answer never mentions (an empty list included) is not acknowledged.
            contract: { successList: 'required', counters: 'unknown' },
            describeRequest: (accepted) => ({ method: 'POST', path: PATH, query: QUERY, body: bodyFor(accepted) }),
            send: async (accepted) => {
                const reqToken = reqTokenNow(); // the newest list answer's, after any conflict re-read
                if (reqToken === null) throw new WriteSendError({ kind: 'not-sent', sent: false, stop: null, message: NO_LOGID });
                return sendWrite(t, site, batchUpdateStockRequest(site, { reqToken, incremental, entries: entriesOf(accepted) }));
            },
            verify: async (asked) => {
                const ids = [...new Set(asked.map((p) => ownerOf.get(p.id)))];
                const again = await readSkuRows(t, site, ids, { what: 'SKU list (read-back)' });
                return new Map(asked.map((p) => {
                    const sku = again.products.get(ownerOf.get(p.id))?.skus.find((s) => s.skuId === p.id);
                    return [p.id, sku === undefined ? null : sku.stockNum];
                }));
            },
        });
        // The restore as the agreement this command reads (`id`, not the `targetId` of the restore entries), ready to write to a file. A stock the command cannot set (below 0: the
        // page's input takes 0 and up) is not in it, and is named with the reason — the agreement it hands out must run as it is.
        const restoreAgreement = { targets: [] };
        const restoreSkipped = [];
        for (const { targetId, to, from } of run.restore) {
            const n = /^-?\d+$/.test(String(to)) ? Number(to) : Number.NaN;
            if (Number.isSafeInteger(n) && n >= 0 && n <= MAX_STOCK) restoreAgreement.targets.push({ id: targetId, to, from });
            else restoreSkipped.push({ id: targetId, to, why: `a stock below 0 cannot be set (the page's input takes 0 to ${MAX_STOCK})` });
        }
        return finishWrite({
            site, command: 'stock-set', execute: opts.execute, run, ctx,
            extra: {
                stockMode: incremental ? 'add (stock_incremental true: the platform adds the number to its own stock)' : 'set (stock_incremental false: the platform sets the stock to the number)',
                productOfSku: Object.fromEntries([...ownerOf]),
                reqToken: { available: reqTokenNow() !== null, source: 'the x-tt-logid response header of the newest list answer read before the send — the pre-read, or the conflict re-read (cut at its first "-", as the page cuts it)' },
                requestContentType: 'application/json (the page\'s own request; the preview shows the body)',
                evidence: 'B: the request is built from the page\'s code and has not been compared with one captured on the wire; the platform has never been sent it',
                // present only when something may have changed and can be set back: an agreement with no target could not be run
                ...(restoreAgreement.targets.length ? { restoreAgreement } : {}),
                ...(restoreSkipped.length ? { restoreSkipped } : {}),
                restoreNote: 'when a SKU may have changed, write `restoreAgreement` of this result to a file as JSON and run `dy fxg stock-set --product-id <the products> --agreement <file> --execute` to write '
                    + 'the old values back (each entry is { "id": <targetId>, "to", "from" } there; the entries of `restore` say targetId and are not an agreement as they stand)',
            },
        });
    } finally {
        t.close();
    }
}
