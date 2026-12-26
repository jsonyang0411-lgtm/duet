// A simulated activityark platform for the registration write commands' tests (activity-withdraw, activity-edit, activity-carry). It answers what the page's code says the real one
// answers and what was read live 2026-10-13: GET sub_activity/<id> (type, end_time in epoch seconds, lock_stock, form_config), POST search-signup-target (the page's list: `targets` and
// `total`, both left out as `{total: 0}` when empty), and the write requests, which change the simulated rows the way `cfg` says. Every value is fictitious; the names carry markers the
// tests look for in a result (a name must never be in one).

import { ok } from './http-harness.mjs';

export const ACT = '6bb000000000000000000a00';
export const SUB = '6bb000000000000000000a01';
export const SKU = '6bb000000000000000000b01';
export const SKU2 = '6bb000000000000000000b02';
export const ITEM = '6bb000000000000000000c01';
export const ITEM2 = '6bb000000000000000000c02';
export const END = Math.floor(Date.parse('2026-11-11T23:59:59+08:00') / 1000);        // epoch seconds, after the harness's clock (2026-10-08)
export const PAST = Math.floor(Date.parse('2026-09-01T00:00:00+08:00') / 1000);
export const SECRETS = Object.freeze(['SKU-NAME-SECRET', 'ITEM-NAME-SECRET', 'SUB-NAME-SECRET', 'https://img.example/secret.png', 'SHOP-SECRET']);

/** A form_config like the real one of 限时特价 (2026-10-13): an ArrayTable of columns, Preview* columns for display and one InputNumber per editable field. */
export function formConfig({ fields = ['activityPrice'], primary = 'sku_id', layout = 'table' } = {}) {
    const column = (name, field) => ({ type: 'void', 'x-component': 'ArrayTable.Column', properties: { [name]: field } });
    const columns = {
        column0: column('index', { type: 'void', 'x-component': 'ArrayTable.Index' }),
        column1: column('skuId', { type: 'string', 'x-component': 'PreviewGoods.Sku' }),
        column2: column('goodsPrice', { type: 'number', 'x-component': 'PreviewText.Currency' }),
        column3: column('stock', { type: 'number', 'x-component': 'PreviewText' }),
    };
    fields.forEach((f, i) => { columns[`column${4 + i}`] = column(f, { type: f === 'activityPrice' || f === 'activityStock' ? 'number' : 'string', 'x-component': f.startsWith('__') ? 'Input' : 'InputNumber' }); });
    columns.operations = { type: 'void', 'x-component': 'ArrayTable.Column', properties: { remove: { type: 'void', 'x-component': 'ArrayTable.Remove' } } };
    const schema = layout === 'table'
        ? { type: 'object', properties: { array: { type: 'array', 'x-component': 'ArrayTable', items: { type: 'object', properties: columns } } } }
        : { type: 'object', properties: { layout: { type: 'void', 'x-decorator': 'FormLayout', properties: Object.fromEntries(fields.map((f) => [f, { type: 'string', 'x-component': 'Input' }])) } } };
    return JSON.stringify({ schema, extends: { primary, formList: [{ key: primary, name: 'primary', type: 'STRING', required: 1 }], formLayout: layout } });
}

/** GET sub_activity/<id>'s data. */
export function subActivity({ id = SUB, type = 1, lockStock = false, end = END, fields = ['activityPrice'], primary = 'sku_id', layout = 'table', form } = {}) {
    return {
        id, activity_id: ACT, name: 'SUB-NAME-SECRET', activity_type: type, lock_stock: lockStock, start_time: PAST, end_time: end, entry_start_time: PAST, entry_end_time: end,
        up_to_standard: true, only_item: false, target_type: 1, sku_count: 0, form_config: form === undefined ? formConfig({ fields, primary, layout }) : form,
    };
}

/** A registered row as the page's mapping reads it (snake_case on the wire; the two info texts are JSON). */
export function row(over = {}) {
    const itemId = over.itemId ?? ITEM;
    const targetId = over.target_id ?? SKU;
    const { itemId: _drop, ...rest } = over;
    return {
        target_id: targetId, status: 3, pending_cancel: false,
        sku_target_info: JSON.stringify({ sku_id: targetId, item_id: itemId, sku_name: 'SKU-NAME-SECRET', stock: 40, tax_type: 0, include_tax: 0 }),
        item_target_info: JSON.stringify({ item_id: itemId, item_name: 'ITEM-NAME-SECRET' }),
        activity_price: 12.5, activity_stock: 10, form_value: '', images: [{ link: 'https://img.example/secret.png' }], seller_name: 'SHOP-SECRET', ...rest,
    };
}

/**
 * cfg: sub (GET data), rows, keywordApplied (the list filters by keyword), withdraw ('auto' | 'cancelled' | 'review' | 'gone' | 'none'), edit ('apply' | 'none' | 'other'),
 * appeal ('moves' | 'none'), carry ('flips' | 'none'), isEnrolled (false | true | 'error'), answer (replaces the write's answer), data (the write answer's data), lag (list reads
 * after a write that still show the old rows), listFailsAfter (the list errors once a write was made), pageCap (the list's page size is capped to this), noTotal (the list answers no
 * total), lie (the list's total says 5 more rows than it returns), edit 'gone' (the edited row leaves the list).
 */
export function platform(cfg = {}) {
    const c = { sub: subActivity(), rows: [row()], keywordApplied: true, withdraw: 'auto', edit: 'apply', appeal: 'moves', carry: 'flips', isEnrolled: false, lag: 0, ...cfg };
    const st = { rows: c.rows.map((r) => ({ ...r })), old: null, stale: 0, writes: [], reads: [], isEnrolled: c.isEnrolled === true };
    const detail = `/api/edith/campaign/sub_activity/${c.sub.id}`;
    const handler = (r) => {
        const isWrite = ['DELETE', 'PUT'].includes(r.method) || (r.method === 'POST' && (r.pathname.endsWith('/item_price_appeal') || r.pathname.endsWith('/item/carry')));
        if (!isWrite) st.reads.push(`${r.method} ${r.pathname}`);
        if (r.method === 'GET' && r.pathname === detail) return ok(c.sub);
        if (r.method === 'POST' && r.pathname === '/api/edith/campaign/search-signup-target') {
            if (c.listFailsAfter && st.writes.length) return { code: -1, success: false, msg: '[服务端处理失败] getRegisteredSkusV2' };
            const shown = st.stale > 0 ? st.old : st.rows;
            if (st.stale > 0) st.stale -= 1;
            const b = r.body;
            const filtered = c.keywordApplied && b.keyword ? shown.filter((x) => x.target_id === b.keyword) : shown;
            const size = c.pageCap ?? b.per_page;
            const page = filtered.slice((b.page - 1) * size, (b.page - 1) * size + size);
            if (c.noTotal) return ok({ targets: page });
            if (c.lie) return ok({ targets: b.page === 1 ? page : [], total: filtered.length + 5 });       // says there are more rows than it ever returns
            return ok(filtered.length === 0 ? { total: 0 } : { targets: page, total: filtered.length });
        }
        const del = /^\/api\/edith\/campaign\/sub_activity\/([^/]+)\/target\/([^/]+)$/.exec(r.pathname);
        if (r.method === 'DELETE' && del) {
            st.writes.push({ method: r.method, pathname: r.pathname, query: r.query, rawBody: r.rawBody, headers: r.headers });
            if (c.answer) return c.answer;
            const t = st.rows.find((x) => x.target_id === del[2]);
            st.old = st.rows.map((x) => ({ ...x }));
            st.stale = c.lag;
            if (t && c.withdraw !== 'none') {
                const how = c.withdraw === 'auto' ? (t.status === 3 ? 'review' : 'cancelled') : c.withdraw;
                if (how === 'gone') st.rows = st.rows.filter((x) => x !== t);
                else t.status = how === 'review' ? 7 : 6;
            }
            return ok(c.data === undefined ? {} : c.data);
        }
        const put = /^\/api\/edith\/campaign\/v2\/sub_activity\/([^/]+)\/target\/([^/]+)$/.exec(r.pathname);
        if (r.method === 'PUT' && put) {
            st.writes.push({ method: r.method, pathname: r.pathname, query: r.query, rawBody: r.rawBody, body: r.body, headers: r.headers });
            if (c.answer) return c.answer;
            const t = st.rows.find((x) => x.target_id === put[2]);
            st.old = st.rows.map((x) => ({ ...x }));
            st.stale = c.lag;
            if (t && c.edit === 'gone') st.rows = st.rows.filter((x) => x !== t);
            else if (t && c.edit !== 'none') {
                const by = c.edit === 'other' ? 1 : 0;
                if (r.body.activity_price !== undefined) t.activity_price = r.body.activity_price + by;
                if (r.body.activity_stock !== undefined) t.activity_stock = r.body.activity_stock + by;
                if (r.body.form_value !== undefined) t.form_value = r.body.form_value;
            }
            return ok(c.data === undefined ? {} : c.data);
        }
        if (r.method === 'POST' && r.pathname.endsWith('/item_price_appeal')) {
            st.writes.push({ method: r.method, pathname: r.pathname, query: r.query, rawBody: r.rawBody, body: r.body, headers: r.headers });
            if (c.answer) return c.answer;
            st.old = st.rows.map((x) => ({ ...x }));
            st.stale = c.lag;
            if (c.appeal === 'moves') for (const t of st.rows) if (t.target_id === r.body.target_id || t.item_target_info.includes(r.body.target_id)) t.status = 14;
            return ok(c.data === undefined ? {} : c.data);
        }
        if (r.method === 'POST' && r.pathname === '/api/edith/is_enrolled') {
            if (c.isEnrolled === 'error') {
                return { code: -1, success: false, msg: '[服务端处理失败]Internal error processing [isEnrolled],java.lang.IllegalArgumentException: pls set activity or subActivity id', data: null };
            }
            if (c.listFailsAfter && st.writes.length) return { code: -1, success: false, msg: '[服务端处理失败] isEnrolled' };
            const shown = st.stale > 0 ? false : st.isEnrolled;
            if (st.stale > 0) st.stale -= 1;
            return ok({ is_enrolled: shown });
        }
        if (r.method === 'POST' && r.pathname.endsWith('/item/carry')) {
            st.writes.push({ method: r.method, pathname: r.pathname, query: r.query, rawBody: r.rawBody, body: r.body, headers: r.headers });
            if (c.answer) return c.answer;
            st.stale = c.lag;
            if (c.carry === 'flips') st.isEnrolled = true;
            return ok(c.data === undefined ? {} : c.data);
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler, cfg: c };
}
