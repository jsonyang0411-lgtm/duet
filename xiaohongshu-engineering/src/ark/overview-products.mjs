// 商品总览表: the 商品管理 list rows joined with the 数据中心 商品排行 rows of one window, one row per item. Pure: no request is made here (src/commands/overview-products.mjs reads
// both and hands them over).
//
// The join key is the list's item_id = the ranking's nitemId (checked 2026-10-15 on the whole account: 295 of the 297 ranking rows of a 7-day window are on the 在售 tab; the other two are
// items the tab no longer lists and are reported, not dropped). An item the ranking has no row for is "no row in the window" — never 0: the ranking lists the items that had figures in
// the window (297 of 933 in-sale items here), so a missing row says nothing about a zero.
//
// What the figures are: money columns are 元 (the data center, as its own column help says); the list's prices are 分 (the 商品管理 list); the list's 销量 columns (近 30 日, 累计) are the
// page's own and one day behind. Not every ranking column adds up over items: a count of people or orders is distinct at the shop level (an order of two items is one order in the
// 商品总览 and one in each item's row: 14 against 7 on the checked window), so only ADDITIVE columns are summed and each run checks them against the 商品总览 of the same window.

import { XhsError, usageError } from '../errors.mjs';

/** The join: the list row's id and the ranking row's id. */
export const JOIN = Object.freeze({ items: 'item_id', ranking: 'nitemId' });

/**
 * The ranking columns whose sum over the items is the 商品总览 figure of the window (checked on the account's 7-day window, 2026-10-15: money columns, 件, PV, 加购件数). Counts of
 * orders, buyers, visitors and refunded orders are distinct counts — they do not add up and are never summed here.
 */
export const ADDITIVE = Object.freeze(['payGmv', 'payNetAmt', 'payGoodsCnt', 'goodsPv', 'cartGoodsCnt', 'refundPayGmv', 'payRefundAmt']);

/** The column kinds that are figures (a text or id column is not part of `sales`). */
const FIGURE_KINDS = new Set(['money', 'ratio', 'count', 'number']);
/** Columns that are typed as numbers but are flags (isChannel 0 / 1), not figures. */
const FLAG_COLUMNS = new Set(['isChannel']);

/** The names `--sort` takes beside the ranking's own column keys. */
export const LIST_SORTS = Object.freeze({
    qty30: (r) => r.listSales.qty30,
    qtyTotal: (r) => r.listSales.qtyTotal,
    stock: (r) => r.stock.total,
    skus: (r) => r.stock.skuCount,
    price: (r) => r.price.minFen,
    notes: (r) => r.notes.count,
    created: (r) => r.times.created?.epochMs ?? null,
    onShelf: (r) => r.times.onShelf?.epochMs ?? null,
    // the derived funnel of a row that has a ranking row (a share is null when its step is missing or 0)
    visitors: (r) => r.funnel?.visitors ?? null,
    cartedNotPaid: (r) => r.funnel?.cartedNotPaid ?? null,
    cartShare: (r) => r.funnel?.cartShare ?? null,
    payShare: (r) => r.funnel?.payShare ?? null,
    cartToPayShare: (r) => r.funnel?.cartToPayShare ?? null,
    // the 推广数据 spend of the product (--with-ads), simple kind then standard kind
    adFeeSimple: (r) => r.ads?.simple?.fee ?? null,
    adFeeStandard: (r) => r.ads?.standard?.fee ?? null,
});

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const num = (v) => (isNum(v) ? v : null);
const text = (v) => (typeof v === 'string' ? v : null);
const flag = (v) => (typeof v === 'boolean' ? v : null);
const cents = (v) => Math.round(v * 100) / 100;
const beijing = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(0, 19).replace('T', ' ');
const when = (ms) => (isNum(ms) ? { epochMs: ms, beijing: beijing(ms) } : null);

/** The figure columns of the ranking block (its descriptors), without the comparison twins (`__ratio`). */
export function salesColumns(columns) {
    if (!Array.isArray(columns)) return [];
    return columns
        .filter((c) => c && c.role === 'metric' && FIGURE_KINDS.has(c.kind) && typeof c.key === 'string' && !c.key.endsWith('__ratio') && !FLAG_COLUMNS.has(c.key))
        .map((c) => ({
            key: c.key, name: c.name ?? null, kind: c.kind, unit: c.unit ?? null, unitSource: c.source ?? null,
            ...(c.unitHint ? { unitHint: c.unitHint } : {}), additive: ADDITIVE.includes(c.key),
        }));
}

/** The category path of a list row (`categories` is in the raw row only; the list's default fields carry the leaf id alone). */
function categoryOf(row) {
    const list = Array.isArray(row.categories) ? row.categories.filter((c) => c && typeof c.name === 'string' && c.name) : [];
    const ordered = [...list].sort((a, b) => (num(a.level) ?? 0) - (num(b.level) ?? 0));
    return { id: text(row.category_id), path: ordered.length ? ordered.map((c) => c.name).join(' > ') : null };
}

/**
 * What the table says about one list row. A row that cannot be named is a changed answer (SCHEMA_MISMATCH); every other field that is absent or of another type is null — never a
 * default (a count that is missing is not 0: `unknown` is counted in the totals).
 */
export function itemFacts(row) {
    if (!row || typeof row !== 'object' || typeof row.item_id !== 'string' || row.item_id === '') {
        throw new XhsError('SCHEMA_MISMATCH', 'a 商品管理 list row has no item_id text: the table is not built from rows it cannot name', {
            hint: 'The list answer may have changed — read "xhs items --raw" and compare. Nothing was returned.',
        });
    }
    const sale = row.sale_qty_info && typeof row.sale_qty_info === 'object' ? row.sale_qty_info : {};
    const noteCount = num(row.product_note_num);
    const buyable = flag(row.buyable);
    const frozen = flag(row.item_freeze);
    const hasNotes = noteCount === null ? null : noteCount > 0;
    return {
        itemId: row.item_id,
        name: text(row.item_name),
        articleNo: text(row.article_no),
        category: categoryOf(row),
        price: { minFen: num(row.min_price), maxFen: num(row.max_price) },
        stock: {
            total: num(row.total_stock), skuCount: num(row.sku_count), onShelfSkuCount: num(row.on_shelf_sku_count), offShelfSkuCount: num(row.off_shelf_sku_count),
            onSaleSkuCount: num(row.on_sale_sku_count), soldOutSkuCount: num(row.sold_out_sku_count),
        },
        state: { buyable, auditStatus: num(row.item_audit_status), frozen, deleted: flag(row.deleted), channel: flag(row.is_channel) },
        notes: {
            count: noteCount,
            ids: Array.isArray(row.product_note_ids) ? row.product_note_ids.filter((x) => typeof x === 'string') : null,
            orderNoteCount: num(row.order_note_num),
        },
        listSales: { qty30: num(sale.sale_qty30), qtyTotal: num(sale.acc_sale_qty), updatedAt: when(sale.sale_qty_update_time) },
        times: { created: when(row.create_time), onShelf: when(row.on_shelf_time), updated: when(row.update_time) },
        adPrerequisites: {
            hasNotes, buyable, notFrozen: frozen === null ? null : !frozen,
            allMet: hasNotes === null || buyable === null || frozen === null ? null : hasNotes && buyable && !frozen,
        },
    };
}

/** The figure cells of one ranking row: every figure column, null kept as null; a cell that is neither a number nor null is listed in `odd`. */
function salesOf(row, columns) {
    const sales = {};
    const odd = [];
    for (const c of columns) {
        const v = row[c.key];
        if (v === undefined || v === null) sales[c.key] = null;
        else if (isNum(v)) sales[c.key] = v;
        else { sales[c.key] = null; odd.push(c.key); }
    }
    return { sales, odd };
}

/**
 * The item's funnel in the window, from its own row: visitors (uv, 商品访客数) → people who added it to the cart (cartUserNum) → people who paid (payUserNum), and the shares between
 * them. DERIVED here, not platform figures: the platform's own 支付转化率 is sales.upr. All three are distinct counts of people, so a step can be larger than the one before it
 * (a buyer who did not add to the cart first): the shares are plain divisions, never capped, and a step missing or 0 leaves its shares null. Not summable over items.
 */
export function funnelOf(sales) {
    const n = (k) => (isNum(sales?.[k]) ? sales[k] : null);
    const visitors = n('uv');
    const cartUsers = n('cartUserNum');
    const payUsers = n('payUserNum');
    const share = (a, b) => (a === null || b === null || b === 0 ? null : a / b);
    return {
        visitors, cartUsers, payUsers,
        cartShare: share(cartUsers, visitors), payShare: share(payUsers, visitors), cartToPayShare: share(payUsers, cartUsers),
        cartedNotPaid: cartUsers === null || payUsers === null ? null : cartUsers - payUsers,
    };
}

const sumOf = (list, key) => {
    let sum = 0;
    let rows = 0;
    let missing = 0;
    for (const s of list) {
        if (s[key] === null || s[key] === undefined) missing += 1;
        else { sum += s[key]; rows += 1; }
    }
    return { sum: cents(sum), rows, missing };
};

/**
 * Join the list rows with the ranking rows and say what the join shows.
 * @param {object} p
 * @param {object[]} p.items      the 商品管理 rows (raw, as the platform sends them)
 * @param {object[]} p.rankingRows the ranking block's rows (flat: column → value)
 * @param {object[]} p.columns    the ranking block's column descriptors
 * @param {object|null} p.overview the 商品总览 block's single row (flat), or null when it was not read
 * @param {boolean} p.rankingComplete whether the ranking was read to its end (its sum is the whole window only then)
 * @returns {{ rows: object[], join: object, totals: object, checks: object, problems: string[], columns: object[] }}
 */
export function buildTable({ items, rankingRows, columns, overview, rankingComplete }) {
    if (!Array.isArray(items) || !Array.isArray(rankingRows)) {
        throw new XhsError('SCHEMA_MISMATCH', 'the 商品管理 list or the 商品排行 answered without a list of rows (withheld or absent): the table is not built from rows it does not have', { hint: 'Read "xhs items" and "xhs item-data" and compare.' });
    }
    const problems = [];
    const cols = salesColumns(columns);
    const colKeys = new Set(cols.map((c) => c.key));
    if (!colKeys.has('payGmv')) throw new XhsError('SCHEMA_MISMATCH', 'the 商品排行 answer has no payGmv column (支付金额): the table is not built from a ranking it cannot read the sales of', { hint: 'The ranking block may have changed — read "xhs item-data --sections items".' });

    // the list rows, each item once
    const facts = [];
    const seenItem = new Set();
    for (const raw of items) {
        const f = itemFacts(raw);
        if (seenItem.has(f.itemId)) { problems.push(`the list repeats item ${f.itemId}: the first row is kept (a paged read can repeat rows when the list changes under it)`); continue; }
        seenItem.add(f.itemId);
        facts.push(f);
    }

    // the ranking rows, each item once
    const byId = new Map();
    const oddCells = [];
    for (const r of rankingRows) {
        const id = text(r?.[JOIN.ranking]);
        if (!id) { problems.push(`a 商品排行 row has no ${JOIN.ranking} text: it cannot be joined and is left out`); continue; }
        if (byId.has(id)) { problems.push(`the ranking repeats item ${id}: the first row is kept`); continue; }
        const { sales, odd } = salesOf(r, cols);
        for (const k of odd) oddCells.push(`${id}.${k}`);
        byId.set(id, { sales, name: text(r.nitemName), firstCategory: text(r.firstCategoryName), secondCategory: text(r.secondCategoryName) });
    }
    if (oddCells.length) problems.push(`${oddCells.length} ranking cell(s) are neither a number nor null (${oddCells.slice(0, 3).join(', ')}${oddCells.length > 3 ? ', …' : ''}): read as missing`);

    const rows = facts.map((f) => {
        const hit = byId.get(f.itemId);
        return { ...f, hasRankingRow: Boolean(hit), sales: hit ? hit.sales : null, funnel: hit ? funnelOf(hit.sales) : null };
    });
    const matched = rows.filter((r) => r.hasRankingRow);
    const notInItems = [...byId.entries()].filter(([id]) => !seenItem.has(id)).map(([id, v]) => ({ itemId: id, name: v.name, sales: v.sales }));

    const additive = cols.filter((c) => c.additive);
    const matchedSales = matched.map((r) => r.sales);
    const strayList = notInItems.map((x) => x.sales);
    const allRanking = [...byId.values()].map((v) => v.sales);
    const additiveSums = (list) => Object.fromEntries(additive.map((c) => [c.key, sumOf(list, c.key)]));

    const knownNotes = rows.filter((r) => r.notes.count !== null);
    const totals = {
        items: rows.length,
        withRankingRow: matched.length,
        withoutRankingRow: rows.length - matched.length,
        sold: matched.filter((r) => isNum(r.sales.payGmv) && r.sales.payGmv > 0).length,
        skus: sumOf(rows.map((r) => ({ v: r.stock.skuCount })), 'v'),
        stock: sumOf(rows.map((r) => ({ v: r.stock.total })), 'v'),
        notes: {
            withNotes: knownNotes.filter((r) => r.notes.count > 0).length,
            withoutNotes: knownNotes.filter((r) => r.notes.count === 0).length,
            unknown: rows.length - knownNotes.length,
        },
        adPrerequisitesMet: rows.filter((r) => r.adPrerequisites.allMet === true).length,
        sales: {
            window: 'the ranking window (see window); only the ADDITIVE columns are summed',
            ofListedItems: additiveSums(matchedSales),
            ofItemsNotInTheList: additiveSums(strayList),
            ofWholeRanking: additiveSums(allRanking),
        },
    };

    // the ranking against the 商品总览 of the same window, on the columns that add up
    const checks = { overview: null };
    if (overview && typeof overview === 'object') {
        if (!rankingComplete) {
            checks.overview = { comparable: false, why: 'the ranking was not read to its end, so its sum is not the whole window' };
        } else {
            const compared = [];
            for (const c of additive) {
                if (!isNum(overview[c.key])) { compared.push({ column: c.key, name: c.name, unit: c.unit, rankingSum: totals.sales.ofWholeRanking[c.key].sum, overview: null, agree: null }); continue; }
                const rankingSum = totals.sales.ofWholeRanking[c.key].sum;
                compared.push({ column: c.key, name: c.name, unit: c.unit, rankingSum, overview: cents(overview[c.key]), agree: rankingSum === cents(overview[c.key]) });
            }
            const decided = compared.filter((x) => x.agree !== null);
            checks.overview = {
                comparable: true, columns: compared, agree: decided.filter((x) => x.agree).length, disagree: decided.filter((x) => !x.agree).map((x) => x.column),
                notCompared: compared.filter((x) => x.agree === null).map((x) => x.column),
            };
            for (const col of checks.overview.disagree) problems.push(`the ranking's ${col} adds up to a figure that is not the 商品总览 of the same window`);
        }
    }

    const join = {
        rule: `${JOIN.items} of the 商品管理 list = ${JOIN.ranking} of the 商品排行`,
        listRows: facts.length,
        rankingRows: byId.size,
        matched: matched.length,
        listItemsWithoutRankingRow: rows.length - matched.length,
        rankingRowsNotInTheList: notInItems.map((x) => ({ itemId: x.itemId, payGmv: x.sales.payGmv ?? null, payGoodsCnt: x.sales.payGoodsCnt ?? null })),
        noRowMeans: 'the ranking has no row for the item in the window: no figure was reported — it is not a zero',
    };
    return { rows, join, totals, checks, problems, columns: cols };
}

/** `--sort field[:asc|desc]` → {field, dir}; `knownFields` are the ranking's figure columns of this run. */
export function parseSort(textValue, knownFields) {
    const known = [...knownFields, ...Object.keys(LIST_SORTS)];
    if (textValue === undefined) return { field: 'payGmv', dir: 'desc' };
    const [field, dir = 'desc', ...rest] = String(textValue).split(':');
    if (rest.length || !['asc', 'desc'].includes(dir)) throw usageError(`--sort is field or field:asc / field:desc (got "${textValue}")`);
    if (!known.includes(field)) throw usageError(`--sort ${field}: not a sortable column; one of ${known.join(', ')}`);
    return { field, dir };
}

const sortValue = (row, field) => (LIST_SORTS[field] ? LIST_SORTS[field](row) : row.sales === null ? null : row.sales[field] ?? null);

/** Rows sorted by the field; a row without a value goes last whatever the direction, ties by item id. */
export function sortRows(rows, { field, dir }) {
    const sign = dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
        const x = sortValue(a, field);
        const y = sortValue(b, field);
        if (x === null && y === null) return a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0;
        if (x === null) return 1;
        if (y === null) return -1;
        if (x !== y) return x < y ? -sign : sign;
        return a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0;
    });
}

/**
 * The row filters of the command, applied by this tool on the rows (the platform is not asked): `notes` 'with' / 'without' on product_note_num (a row that does not say is in neither),
 * `sold` on payGmv > 0 in the window. Each filter reports how many rows it held to its rule and how many it could not judge.
 */
export function filterRows(rows, { notes, sold }) {
    const report = [];
    let out = rows;
    if (notes) {
        const judged = out.filter((r) => r.notes.count !== null);
        const kept = judged.filter((r) => (notes === 'with' ? r.notes.count > 0 : r.notes.count === 0));
        report.push({
            filter: 'notes', asked: notes, rule: notes === 'with' ? 'product_note_num > 0 (the list row\'s published-note count)' : 'product_note_num = 0',
            rows_checked: judged.length, rows_unverifiable: out.length - judged.length, kept: kept.length, verdict: out.length === judged.length ? 'verified' : 'partial',
            ...(out.length === judged.length ? {} : { why: 'a row without a numeric product_note_num is in neither side' }),
        });
        out = kept;
    }
    if (sold) {
        const kept = out.filter((r) => r.sales !== null && isNum(r.sales.payGmv) && r.sales.payGmv > 0);
        report.push({
            filter: 'sold', asked: true, rule: 'payGmv (支付金额, 元) > 0 in the window; an item without a ranking row has no figure and is not kept',
            rows_checked: out.length, rows_unverifiable: 0, kept: kept.length, verdict: 'verified',
        });
        out = kept;
    }
    return { rows: out, report };
}

/**
 * Join the 推广数据 reports of the products (ad-report --source spu, one table per kind of 推广) onto the table's rows. The report table's row carries the product as `spuId` (the page
 * reads rowData.spuId / spuName / spuPic, ads-cf modules 10798 and 93238; no row has been seen yet: the account has no spend); a row without it is a changed answer. A product with no
 * row of a kind spent nothing that the report lists: `null`, not 0 — and the kinds are never added together here.
 * @param {object[]} rows   the table's rows (itemId)
 * @param {Record<string, object[]>} reports  kind → the report's typed rows
 * @param {string[]} columns the report columns to carry (fee, impression, click)
 */
export function attachAds(rows, reports, columns = ['fee', 'impression', 'click']) {
    const problems = [];
    const byKind = {};
    for (const [kind, list] of Object.entries(reports)) {
        const m = new Map();
        for (const r of list) {
            const id = text(r?.spuId);
            if (!id) throw new XhsError('SCHEMA_MISMATCH', `a ${kind} report row (source spu) has no spuId text: the products cannot be told apart`, { hint: 'The report row shape may have changed — read "xhs ad-report --source spu --pattern table".' });
            if (m.has(id)) { problems.push(`the ${kind} report repeats product ${id}: the first row is kept`); continue; }
            m.set(id, Object.fromEntries(columns.map((c) => [c, r[c] === undefined ? null : r[c]])));
        }
        byKind[kind] = m;
    }
    const known = new Set(rows.map((r) => r.itemId));
    const out = rows.map((r) => ({ ...r, ads: Object.fromEntries(Object.keys(byKind).map((k) => [k, byKind[k].get(r.itemId) ?? null])) }));
    const strays = {};
    for (const [kind, m] of Object.entries(byKind)) strays[kind] = [...m.entries()].filter(([id]) => !known.has(id)).map(([id, v]) => ({ itemId: id, ...v }));
    const totals = {};
    for (const kind of Object.keys(byKind)) {
        totals[kind] = {
            products: byKind[kind].size,
            ofListedItems: Object.fromEntries(columns.map((c) => [c, sumOf(out.filter((r) => r.ads[kind]).map((r) => r.ads[kind]), c)])),
            notInTheList: strays[kind].length,
        };
    }
    return { rows: out, totals, strays, problems };
}
