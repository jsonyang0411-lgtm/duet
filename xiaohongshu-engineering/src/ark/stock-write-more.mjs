// 商品 · 库存管理的其余两个行内写 (解除仓库绑定、清空在仓库存): the requests and the judgement around them. Pure — no browser, no network.
//
// Both are icons in the cells of the 库存管理 list (itemark chunk all/3502.c55a7ce8.js, module 28322, the components StockInfoCell @9081 and StockCell @13058), `transform: false`,
// so the keys on the wire are the camelCase of the code:
//
//   POST /api/edith/product/remove_sku_whcodes    {skuId, whcodes: [one warehouse code]}                      (解除: StockInfoCell, popover 「确认解除该商品与仓库的绑定关系？」)
//   POST /api/edith/product/batch_clear_sku_stock {skuIds: [one SKU id], async: false, whcode?}            (清空: StockCell, popover 「确认清空在仓库存？」; the toolbar's batch form is async: true)
//
// What a "row" is: the list row of a SKU, and — when a multi-warehouse SKU's row is expanded — one child row per warehouse (a copy of the SKU's row whose baseStockInfos holds that one
// warehouse; module 28322 function R). The icons are drawn only when `enableMultiWarehouse && !(unionType === 1 || isChannel || ipq > 1 || the shop is frozen || itemFreeze)`:
//   * unbind sends {skuId, whcodes: [baseStockInfos[0].whcode]} from a row with exactly one warehouse — the SKU's only one (unbinding it leaves the SKU with none) or a child row;
//   * clear sends {skuIds: [skuId], async: false, whcode: <that one warehouse>} from such a row too, and WITHOUT whcode from a row with several warehouses or an expanded parent — which
//     clears every warehouse of the SKU. The page's popover says nothing more than 「确认清空在仓库存？」; the toolbar's batch dialog says 「清空后操作不可恢复」.
//
// The answers are never read by the page (a resolved call is "解除成功" / "清空成功", a rejection shows the platform's message); what the platform does with them has never been seen on the
// account these were built on: it has no multi-warehouse SKU (a stock list filtered to 多仓区域库存 is empty), so the icons exist for none of its SKUs. The judgement here is the page's
// own rule on the list row, and the result is the stock list read again.
//
// Never built here: the toolbar's batch clear (async: true, a task), the clear of several SKUs, the multi-warehouse editor of 编辑库存 (adjust_sku_stock with several rows and removeTag).

import { XhsError, usageError } from '../errors.mjs';

export const STOCK_MORE_APP = 'itemark';
export const UNBIND_PATH = 'edith:/product/remove_sku_whcodes';
export const CLEAR_PATH = 'edith:/product/batch_clear_sku_stock';

const SKU_ID = /^[A-Za-z0-9_-]{1,64}$/;
const WAREHOUSE = /^[A-Za-z0-9_-]{1,40}$/;
/** The list row's unionType 1 is a 组合品 (the page's own `1 === rowData.unionType`). */
export const UNION_TYPE = 1;

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 库存管理 page and compare. Nothing was sent.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// ════════ the options and the requests ════════

export function checkSkuId(value) {
    const v = String(value ?? '').trim();
    if (!SKU_ID.test(v)) throw usageError('--sku-id is required and must be a SKU id (letters, digits, "_" and "-"); "xhs stock" lists them');
    return v;
}

export function checkWarehouse(value, flag = '--warehouse') {
    const v = String(value ?? '').trim();
    if (!WAREHOUSE.test(v)) throw usageError(`${flag} must be a warehouse code (letters, digits, "_" and "-", at most 40 characters); "xhs stock --code <sku id>" shows the SKU's warehouses`);
    return v;
}

/** The unbind request body as the page sends it: the SKU and the list of exactly one warehouse. */
export function unbindBody({ skuId, whcode }) {
    return { skuId: checkSkuId(skuId), whcodes: [checkWarehouse(whcode)] };
}

/** The clear request body as the page sends it (key order skuIds, async, whcode): `async` is false, `whcode` is left out when every warehouse of the SKU is meant. */
export function clearBody({ skuId, whcode }) {
    const body = { skuIds: [checkSkuId(skuId)], async: false };
    if (whcode !== undefined) body.whcode = checkWarehouse(whcode);
    return body;
}

/** The write guard's shape check of the unbind (src/write-guard.mjs `item.stock.unbind`): a problem text or null. */
export function stockUnbindProblem(b) {
    if (typeof b.skuId !== 'string' || !SKU_ID.test(b.skuId)) return 'skuId must be the SKU\'s id (a text)';
    if (!Array.isArray(b.whcodes) || b.whcodes.length !== 1) return 'whcodes must be a list of exactly one warehouse code (the page sends the one warehouse of the row)';
    if (typeof b.whcodes[0] !== 'string' || !WAREHOUSE.test(b.whcodes[0])) return 'a warehouse code is a text of letters, digits, "_" and "-"';
    return null;
}

/** The write guard's shape check of the single-row clear (`item.stock.clear`): a problem text or null. */
export function stockClearProblem(b) {
    const ids = b.skuIds;
    if (!Array.isArray(ids) || ids.length !== 1 || typeof ids[0] !== 'string' || !SKU_ID.test(ids[0])) {
        return 'skuIds must be a list of exactly one SKU id (the row action of the list; the toolbar\'s batch form is not built)';
    }
    if (b.async !== false) return 'async must be false: the toolbar\'s asynchronous batch form (a task id) is not built';
    if ('whcode' in b && (typeof b.whcode !== 'string' || !WAREHOUSE.test(b.whcode))) return 'whcode, when given, must be one warehouse code (a text of letters, digits, "_" and "-")';
    return null;
}

// ════════ the row ════════

/**
 * The facts of one stock list row that the page's icon rule reads, plus its warehouses. A missing or mistyped field is SCHEMA_MISMATCH: the page reads a missing flag as off and a
 * missing `ipq` as 1 — display defaults, not answers — and this write is not judged on a default.
 */
export function stockFacts(row) {
    if (!isObject(row)) throw changed('a stock list row is not an object');
    const label = `SKU ${row.skuId}`;
    const bool = (k) => {
        if (typeof row[k] !== 'boolean') throw changed(`${label} has no boolean "${k}"; the page reads a missing flag as off, this write does not`);
        return row[k];
    };
    const int = (k) => {
        if (!Number.isSafeInteger(row[k])) throw changed(`${label} has no whole-number "${k}"`);
        return row[k];
    };
    if (!Array.isArray(row.baseStockInfos)) throw changed(`${label} has no baseStockInfos list; a missing list is not "no warehouse"`);
    const warehouses = row.baseStockInfos.map((b, i) => {
        if (!isObject(b) || typeof b.whcode !== 'string' || b.whcode === '' || !Number.isFinite(b.stock)) {
            throw changed(`${label}: warehouse record ${i + 1} has no whcode and numeric stock`);
        }
        return { whcode: b.whcode, stock: b.stock, reservedStock: Number.isFinite(b.reservedStock) ? b.reservedStock : null };
    });
    const codes = warehouses.map((w) => w.whcode);
    if (new Set(codes).size !== codes.length) throw changed(`${label} lists a warehouse twice`);
    return {
        skuId: row.skuId, deleted: bool('deleted'), isChannel: bool('isChannel'), enableMultiWarehouse: bool('enableMultiWarehouse'), itemFreeze: bool('itemFreeze'),
        unionType: int('unionType'), ipq: int('ipq'), warehouses,
    };
}

/** The row of the SKU asked for among the rows a keyword search returned (a code can match other SKUs: those are strays). */
export function stockSubject(rows, skuId) {
    const mine = rows.filter((r) => r?.skuId === skuId);
    if (mine.length > 1) throw changed(`the stock list names SKU ${skuId} ${mine.length} times`);
    return { found: mine.length === 1, facts: mine.length === 1 ? stockFacts(mine[0]) : null, stray: rows.length - mine.length };
}

/**
 * Why the page draws no icon for this SKU (the page's own rule, see the header) — every reason that holds, in the page's words where it has any (it has none for these icons: the
 * icon is simply not there, so the reasons are the rule's own terms). `action` is 'unbind' or 'clear' and only changes what is said about the way out.
 */
export function iconProblems(facts, { sellerFreeze, action }) {
    const out = [];
    if (facts.deleted) out.push('the SKU is deleted');
    if (!facts.enableMultiWarehouse) {
        out.push(action === 'unbind'
            ? 'the SKU is not a 多仓区域库存 SKU (enableMultiWarehouse is false): the page offers 解除绑定 only for those'
            : 'the SKU is not a 多仓区域库存 SKU (enableMultiWarehouse is false): the page offers 清空在仓库存 in the list only for those — "xhs stock-adjust --set 0" is the page\'s own 清空库存 of the 编辑库存 drawer');
    }
    if (facts.unionType === UNION_TYPE) out.push('a 组合品 (unionType 1): the page draws no icon for it');
    if (facts.isChannel) out.push('a channel SKU (isChannel): its stock is the owner SKU\'s and the page draws no icon for it');
    if (facts.ipq > 1) out.push(`a 多包组 (ipq ${facts.ipq} > 1): the page draws no icon for it`);
    if (sellerFreeze) out.push('the shop is frozen (您的店铺被冻结): the page draws no icon');
    if (facts.itemFreeze) out.push('the item is frozen (商品被禁售, itemFreeze): the page draws no icon');
    return out;
}

const NO_ROW = 'the SKU is not on the common stock list (a wrong id, or a channel SKU: the channel tab is not edited here)';
const sortedCodes = (list) => list.map((w) => w.whcode).sort();

// ════════ the judgement ════════

/**
 * Before an unbind is sent. Returns { conflict } (a reason, nothing is sent) or { request, requested, rest, warnings }:
 * `requested` is what the stock list must show afterwards — the SKU's other warehouses, exactly.
 */
export function judgeUnbind({ subject, sellerFreeze, whcode }) {
    if (!subject.found) return { conflict: NO_ROW };
    const f = subject.facts;
    const problems = iconProblems(f, { sellerFreeze, action: 'unbind' });
    if (problems.length) return { conflict: problems.join('；') };
    const bound = sortedCodes(f.warehouses);
    if (!bound.includes(whcode)) {
        return { conflict: `the SKU has no stock record in warehouse "${whcode}" (it has: ${bound.join(', ') || 'none'}): already unbound, or a wrong code` };
    }
    const rest = bound.filter((c) => c !== whcode);
    const warnings = [];
    if (rest.length === 0) warnings.push('this is the SKU\'s only warehouse: unbinding it leaves the SKU with no warehouse, and a SKU with none cannot be sold');
    warnings.push('buyers can no longer buy the SKU from this warehouse at once; this tool has no command that binds a warehouse again (the page\'s multi-warehouse 编辑库存 editor does)');
    return {
        request: unbindBody({ skuId: f.skuId, whcode }), requested: { warehouses: rest }, rest,
        others: f.warehouses.filter((w) => w.whcode !== whcode), warnings,
    };
}

/**
 * Before a clear is sent. `whcode` names one warehouse; `all` asks for every warehouse of the SKU (the request then carries no whcode, as the page's parent row sends it).
 * Returns { conflict }, { atDesired } (every warehouse it would clear is at 0 already) or { request, requested, targets, others, form, warnings }.
 * The form is the page's: 'row' (a row with exactly one warehouse: whcode is that warehouse) or 'whole' (several warehouses, no whcode, all of them).
 */
export function judgeClear({ subject, sellerFreeze, whcode, all }) {
    if (!subject.found) return { conflict: NO_ROW };
    const f = subject.facts;
    const problems = iconProblems(f, { sellerFreeze, action: 'clear' });
    if (problems.length) return { conflict: problems.join('；') };
    const ws = f.warehouses;
    if (ws.length === 0) return { conflict: 'the SKU has no per-warehouse stock records (baseStockInfos is empty): its stock is unknown, not 0, and there is no warehouse row to clear' };
    let targets;
    let sendWhcode;
    let form;
    if (ws.length === 1) {
        if (whcode !== undefined && whcode !== ws[0].whcode) {
            return { conflict: `the SKU has no stock record in warehouse "${whcode}" (it has: ${ws[0].whcode})` };
        }
        targets = ws;
        sendWhcode = ws[0].whcode;
        form = 'row';
    } else if (whcode !== undefined) {
        const w = ws.find((x) => x.whcode === whcode);
        if (!w) return { conflict: `the SKU has no stock record in warehouse "${whcode}" (it has: ${sortedCodes(ws).join(', ')})` };
        targets = [w];
        sendWhcode = whcode;
        form = 'row';
    } else if (all) {
        targets = ws;
        sendWhcode = undefined;
        form = 'whole';
    } else {
        return { conflict: `the SKU has ${ws.length} warehouses (${sortedCodes(ws).join(', ')}): name one with --warehouse, or give --all-warehouses to clear every one of them` };
    }
    const others = ws.filter((w) => !targets.includes(w));
    if (targets.every((t) => t.stock === 0)) return { atDesired: true, targets, others, form };
    const warnings = [];
    if (form === 'whole') warnings.push(`every one of the SKU's ${ws.length} warehouses is cleared (the request carries no whcode, as the page's row of a multi-warehouse SKU sends it)`);
    if (targets.some((t) => t.reservedStock !== null && t.reservedStock > 0)) {
        warnings.push('a target warehouse has reservedStock above 0: what the clear does to the reserved part is not known (the page does not say)');
    }
    warnings.push('buyers see the cleared warehouse as sold out at once; the batch dialog of the toolbar calls it 清空后操作不可恢复 and there is no command here that puts the numbers back (stock-adjust refuses multi-warehouse SKUs); the stock change log keeps the earlier numbers');
    return {
        request: clearBody({ skuId: f.skuId, whcode: sendWhcode }),
        requested: { stocks: Object.fromEntries(targets.map((t) => [t.whcode, 0]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) },
        targets, others, form, warnings,
    };
}

// ════════ the read-back ════════

/** What the stock list says after an unbind: the SKU's warehouses, sorted. A SKU the list no longer shows reads back as nothing (unverified, never "gone = unbound"). */
export function observedAfterUnbind(subject) {
    return subject.found ? { warehouses: sortedCodes(subject.facts.warehouses) } : {};
}

/** What the stock list says after a clear: the stock of each target warehouse that is still listed. */
export function observedAfterClear(subject, targets) {
    if (!subject.found) return {};
    const now = new Map(subject.facts.warehouses.map((w) => [w.whcode, w.stock]));
    const stocks = {};
    for (const code of targets.map((t) => t.whcode).sort()) if (now.has(code)) stocks[code] = now.get(code);
    return { stocks };
}

/** Warehouses of the SKU that were not named and moved: gone from the list (unbind and clear), or — for a clear — with another stock than before. */
export function otherWarehousesMoved({ others, subject, action }) {
    if (!subject.found) return [`the SKU is no longer on the common stock list`];
    const now = new Map(subject.facts.warehouses.map((w) => [w.whcode, w.stock]));
    const moved = [];
    for (const o of others) {
        if (!now.has(o.whcode)) moved.push(`warehouse ${o.whcode}, which was not named, is no longer listed for the SKU`);
        else if (action === 'clear' && now.get(o.whcode) !== o.stock) moved.push(`warehouse ${o.whcode}, which was not named, went from ${o.stock} to ${now.get(o.whcode)} (a sale or return in between, or something this request did)`);
    }
    return moved;
}

export const STOCK_MORE_UNITS = Object.freeze({
    stock: '件 (units) per warehouse: baseStockInfos[].stock of the stock list, the number the 编辑库存 drawer changes by stockChange',
    reservedStock: '件, the part of it that is reserved (not changed by anything here; what a clear does to it is not known)',
});
