// `fxg stock-alarms`: the shop's custom stock alarm rules (库存管理 › 自定义预警 › 「查看全部商品」). MODULE-MAP FX-04 (库存预警). Read only; it is also the read
// `fxg stock-alarm-set` and `fxg stock-alarm-delete` plan from and read back with.
//
// EVIDENCE GRADE B (the page's own code; no capture holds an answer of this endpoint — evidence request R6 in the handoff). The request and the answer's fields are
// in stock-alarm-common.mjs's header: GET /stock/alarm/custom_setting_list with page (from 0), pageSize (10 or 20) and, when typed into the page's search form,
// product_name, product_id_list, sku_id_list (comma-joined ids), plus the ffa-order request class's appid / _bid / aid. An answer is { data: [rule rows], total }; each row
// carries custom_alarm_id, product_info { product_id, product_name, product_status }, sku_info { sku_id, sku_desc } (no sku_id: a product-level rule) and alarm_setting
// [{ alarm_type, alarm_threshold }]. Anything else — a row without an id / product / alarm_setting list, a threshold that is not a plain number, an alarm type twice in a
// rule, a total that disagrees with the rows — is SCHEMA_MISMATCH. Not seen: any answer of this endpoint (so the envelope keys, the type of ids and thresholds are the
// page code's), a rule with alarm type 2, the platform's cap on page sizes above 20, whether the list also answers rules of the industry / shop-wide settings.
// Units: alarm type 1's threshold is a stock count, type 3's a percentage (the page prints 「缺货率高于 N%」); the numbers are shown as the platform sent them.
// The filters are the platform's to honour, and none has been seen working: --product-id and --sku-id are checked against the rows that come back (a row of another product / SKU is listed in
// `unmatchedRows`, the read is not called complete and a note says so), --name is the platform's own (possibly fuzzy) match and is not re-checked.

import { usageError } from '../../errors.mjs';
import { LIST_HELP, LIST_OPTIONS, listOptions, readJson, readList } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { parseIdList } from '../../write-command.mjs';
import { makeTransport } from '../request-options.mjs';
import { ALARM_PAGE_SIZE, alarmListRequest, alarmPage, filterAudit, withFilterAudit } from './stock-alarm-common.mjs';

export const MAX_IDS = 20;

export const options = {
    'product-id': { type: 'string' }, 'sku-id': { type: 'string' }, name: { type: 'string' }, ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg stock-alarms — the shop's custom stock alarm rules, per product or SKU (read only)

  --product-id <a,b,…> only the rules of these products (digits, at most ${MAX_IDS}): the page's product id search — it MAY also return the SKU-level rules of them (not established)
  --sku-id <a,b,…>     only the rules of these SKUs (digits, at most ${MAX_IDS})
  --name <text>        only products whose name matches (the page's 商品名称 search; sent as it is, the platform's own match: not re-checked here)
${LIST_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

GET /stock/alarm/custom_setting_list, the 库存管理 page's 自定义预警 rule list (the page sizes are 10 and 20: --page-size takes at most ${ALARM_PAGE_SIZE}, default 10). rows: alarmId,
productId, productName, productStatus (the platform's number: 0 售卖中, 1 已下架, 2 / -2 已删除, -1 审核驳回 per the page), skuId and skuDesc (null for a product-level rule) and rules:
[{ type, kind, threshold }] — type is the platform's alarm type (1 stock, 2 sold-out, 3 shortage-rate: kind names them, an unknown type has kind null and stays its number),
threshold the number as the platform sent it (a stock count for type 1, a percentage for type 3; null for sold-out). An empty result is a real empty list (no rule matches),
never a failed read. Evidence grade B: the request and the answer's fields come from the page's code; no capture holds an answer of this endpoint (the answer is checked
strictly and a changed shape is SCHEMA_MISMATCH). The HTTP form is unverified.
The ids you filter by are held against the rows that come back: a platform that did not honour --product-id / --sku-id would answer the whole list, and a row that does not belong (another product's
for --product-id; anything but one of these SKUs' own rules for --sku-id) is kept but named in unmatchedRows, the read is then not complete (complete false) and a note says so. A product's SKU-level
rules are rows of that product, not unmatched.
`;

/** What the command shows for a rule row. */
export function alarmRow(r) {
    return {
        alarmId: r.alarmId, productId: r.productId, productName: r.productName, productStatus: r.productStatus, skuId: r.skuId, skuDesc: r.skuDesc,
        rules: r.rules.map((x) => ({ type: x.type, kind: x.kind, threshold: x.threshold })),
    };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const filter = {};
    if (opts['product-id'] !== undefined) filter.productIds = parseIdList(opts['product-id'], { name: 'product-id', max: MAX_IDS });
    if (opts['sku-id'] !== undefined) filter.skuIds = parseIdList(opts['sku-id'], { name: 'sku-id', max: MAX_IDS });
    if (opts.name !== undefined) {
        if (opts.name.trim() === '' || opts.name.length > 100) throw usageError('--name needs some text (at most 100 characters)');
        filter.productName = opts.name;
    }
    const paging = listOptions(opts, { defaultPageSize: 10, maxPageSize: ALARM_PAGE_SIZE });
    // what the ids say about a row: a product's own rule and the SKU-level rules under it all carry the product's id; a SKU filter wants the SKU's own rule
    const audit = filterAudit([
        ...(filter.productIds === undefined ? [] : [{ name: '--product-id', ok: (r) => filter.productIds.includes(r.productId) }]),
        ...(filter.skuIds === undefined ? [] : [{ name: '--sku-id', ok: (r) => r.skuId !== null && filter.skuIds.includes(r.skuId) }]),
    ]);
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: '抖店自定义库存预警规则', ...paging, firstPage: 0,
            readPage: async (page, pageSize) => {
                const what = `自定义库存预警规则 page ${page}`;
                const json = await readJson(t, site, alarmListRequest(site, { page, pageSize, ...filter }), { what });
                return alarmPage(json, what);
            },
            rowKey: (r) => r.alarmId,
            project: (r) => {
                audit.check(r, r.alarmId);
                return opts.raw ? r.row : alarmRow(r);
            },
        });
        return {
            result: {
                site: site.id, command: 'stock-alarms',
                filter: { productIds: filter.productIds ?? null, skuIds: filter.skuIds ?? null, name: filter.productName ?? null },
                ...withFilterAudit(list, audit, ctx),
            },
        };
    } finally {
        t.close();
    }
}
