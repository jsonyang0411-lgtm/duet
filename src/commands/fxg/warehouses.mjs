// `fxg warehouses`: the shop's warehouses as the 库存管理 page's warehouse filter lists them — id, name, code. Read only. MODULE-MAP FX-17.
//
// EVIDENCE. The request was captured on the wire (2026-09-28, the 库存管理 page, capture fxg-stock; grade A): GET /stock/index/warehouse_list with no business parameter — only the request
// class's appid, __token, _bid, aid, _lid — answered { code: 0, data: [], log_id, msg }: an EMPTY list (no row was ever seen). The rows and the name search are read from the page's own code
// (grade B; the local script store, ffa-order, 2026-09-29): the 库存管理 page's warehouse picker (async/stock-manage-entry.95a48ad1.js; the same picker in 9444.d0009c93.js and
// 342.8a1bc9d9.js) loads `get("/stock/index/warehouse_list")` and maps `data` to options { value: warehouse_id, name: warehouse_name, label: warehouse_name over warehouse_code }; typing in it
// asks `get("/stock/index/warehouse_list", { warehouse_name })`; one variant asks page 1 with pageSize 400 (not sent here: the default call has no paging and its answer no total).
// The query this tool sends is the module's stock requests' own (appid 1, _bid ffa_order, aid 4272 — `fxg stock` and the stock write commands send the same); __token, _lid and the page
// SDK's signature are not sent.
//
// Answer contract: data a list (the captured answer's shape); every row an object with a warehouse_id; warehouse_name and warehouse_code text when present. data that is not a list is
// SCHEMA_MISMATCH, never "no warehouses".
//
// Not seen: any warehouse row, the name search on the wire, whether the list is ever paged, the HTTP form. The 区域仓 / warehouse management pages (/fulfillment/warehouse/…) are another
// list with more fields and are not read here.

import { usageError } from '../../errors.mjs';
import { readJson, rowsField, schemaMismatch } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { idText } from './write-common.mjs';

export const PATH = '/stock/index/warehouse_list';
/** The stock app's common query (the captured requests of the 库存管理 page carry these keys; `fxg stock` sends the same values). */
export const STOCK_QUERY = Object.freeze({ appid: '1', _bid: 'ffa_order', aid: '4272' });

export const options = { name: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg warehouses — the shop's warehouses, as the 库存管理 page's warehouse filter lists them (read only)

  --name <text>        the picker's own search (warehouse_name; never sent on the wire)
  --raw                keep every field of the platform's rows
  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request: GET ${PATH} — the 库存管理 page's own (captured on the wire, with no business parameter). Each row: warehouseId, name, code
(warehouse_id, warehouse_name, warehouse_code: what the page's picker shows). No paging: the page's call has none, and its answer no total.
Empty: data [] is an empty list for this request — the only answer ever seen; data that is not a list, or a row without warehouse_id, is SCHEMA_MISMATCH.
Evidence: the request was captured (grade A; its answer was EMPTY); the row fields and the name search are grade B (the page's code); no row has ever been seen.
Not verified: any row, the name search, the HTTP form. The warehouse management pages (/fulfillment/warehouse/…) are another list, not read here.
`;

/** One answer: the rows, checked. */
export function warehousePage(json, what = '仓库列表') {
    const list = rowsField(json, 'data', what);
    list.forEach((row, i) => {
        const at = `${what} row ${i}`;
        if (row === null || typeof row !== 'object' || Array.isArray(row)) throw schemaMismatch(at, 'is not an object');
        if (idText(row.warehouse_id) === null) throw schemaMismatch(at, 'has no warehouse_id (the page\'s picker uses it as the option value)');
        for (const f of ['warehouse_name', 'warehouse_code']) {
            if (row[f] !== undefined && row[f] !== null && typeof row[f] !== 'string') throw schemaMismatch(at, `"${f}" is not text (the page shows it as text)`);
        }
    });
    return list;
}

export const warehouseRow = (row) => ({ warehouseId: idText(row.warehouse_id), name: row.warehouse_name ?? null, code: row.warehouse_code ?? null });

export function warehouseRequest(site, name = null) {
    return buildRequest({ site, path: PATH, query: { ...(name === null ? {} : { warehouse_name: name }), ...STOCK_QUERY } });
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    let name = null;
    if (opts.name !== undefined) {
        if (opts.name === '' || opts.name.length > 100 || /[\u0000-\u001f\u007f]/.test(opts.name)) throw usageError('--name must be the text of a warehouse name (1 to 100 characters, no control characters)');
        name = opts.name;
    }
    const t = await makeTransport(site, opts, ctx);
    try {
        const what = '仓库列表';
        const list = warehousePage(await readJson(t, site, warehouseRequest(site, name), { what }), what);
        return {
            result: {
                site: site.id, command: 'warehouses', request: { name }, returned: list.length, rows: opts.raw ? list : list.map(warehouseRow),
                ...(list.length === 0 ? { note: `the platform lists no warehouse for this request${name === null ? '' : ' (the name search)'}; the one answer ever seen was empty too, so what a non-empty list looks like is the page's code, not an observation` } : {}),
            },
        };
    } finally {
        t.close();
    }
}
